import { randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AtlasError } from '@atlas/protocol/errors';
import { fypPossessionLessons } from '@atlas/protocol/fyp-possession';
import type { Workspace } from '@atlas/protocol/workspace';
import { workspaceOperationSchemas } from '@atlas/protocol/workspace-operations';
import { MAX_NODE_FRAME_BYTES } from '@atlas/protocol/node-protocol';

type Input = ReturnType<typeof workspaceOperationSchemas.football_control.parse>;
const execFileAsync = promisify(execFile);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const POLICY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DEFAULT_POLICY_ID = 'football-v1';
const EXECUTABLE_POLICIES: Record<string, { contractId: string; behavior: string; observations: number;
    actions: number; branches?: number[]; trainer: string; config: string; scene: string; }> = {
    'football-v1': {
        contractId: 'fyp-football-v1', behavior: 'FootballV1', observations: 25, actions: 8,
        trainer: 'poca', config: 'Training/football_v1.yaml', scene: 'Assets/Football/Scenes/OpenGoalClose.unity',
    },
    'football-instruction-v3': {
        contractId: 'football-observation-v3', behavior: 'FootballInstructionV3', observations: 93, actions: 8,
        trainer: 'poca', config: 'Training/football_instruction_v3.yaml', scene: 'Assets/Football/Scenes/OpenGoalClose.unity',
    },
    'football-navigation-v4': {
        contractId: 'football-observation-v4', behavior: 'FootballNavigationV4', observations: 98, actions: 8,
        trainer: 'poca', config: 'Training/football_navigation_v4.yaml', scene: 'Assets/Football/Scenes/StationaryBallAcquisition.unity',
    },
    'football-navigation-v5': {
        contractId: 'football-observation-v5', behavior: 'FootballNavigationV5', observations: 101, actions: 8,
        trainer: 'poca', config: 'Training/football_navigation_v5.yaml', scene: 'Assets/Football/Scenes/MixedStationaryNavigation.unity',
    },
    'football-possession': {
        contractId: 'football-possession-observation', behavior: 'FootballPossession', observations: 82,
        actions: 5, branches: [2, 3], trainer: 'poca', config: 'Training/football_possession.yaml',
        scene: 'Assets/Football/Scenes/FinishFromPossession.unity',
    },
    'football-direct-selfplay': {
        contractId: 'football-possession-observation', behavior: 'FootballDirectSelfPlay', observations: 82,
        actions: 5, branches: [2, 3], trainer: 'poca', config: 'Training/football_direct_selfplay.yaml',
        scene: 'Assets/Football/Scenes/DirectSelfPlay3v3.unity',
    },
};
const cleanEnv = (): NodeJS.ProcessEnv => Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER', 'LOGNAME']
        .filter(name => process.env[name] !== undefined)
        .map(name => [name, process.env[name]]),
);

function safeSource(workspace: Workspace, relative: string) {
    const root = realpathSync(workspace.rootPath);
    const source = path.join(root, relative);
    const resolved = realpathSync(source);
    if (!resolved.startsWith(root + path.sep) || lstatSync(source).isSymbolicLink() ||
        !statSync(resolved).isFile())
        throw new AtlasError('FYP file is not a regular source in its Unity checkout.', 'DRIVER_UNAVAILABLE');
    return resolved;
}

function fypWorkspace(workspace: Workspace) {
    if (workspace.kind !== 'unity' || workspace.status !== 'active' || workspace.name !== 'FYP')
        throw new AtlasError('FYP requires its own registered, active Unity checkout.', 'WORKSPACE_UNAVAILABLE');
}

function fypPolicyRecords(workspace: Workspace) {
    fypWorkspace(workspace);
    const root = realpathSync(workspace.rootPath);
    const directory = path.join(root, 'Training', 'policies');
    if (!existsSync(directory)) {
        const legacyFile = safeSource(workspace, 'Training/atlas_contract.json');
        let legacy: any;
        try { legacy = JSON.parse(readFileSync(legacyFile, 'utf8')); }
        catch { throw new AtlasError('FYP policy catalogue is missing or unreadable.', 'DRIVER_UNAVAILABLE'); }
        if (legacy.contract_id !== 'fyp-football-v1' || legacy.behavior !== 'FootballV1' ||
            legacy.observations?.size !== 25 || legacy.actions?.continuous !== 8)
            throw new AtlasError('FYP policy catalogue is missing and the legacy contract is incompatible.', 'DRIVER_UNAVAILABLE');
        return [{
            record_schema_version: 1, policy_id: DEFAULT_POLICY_ID, display_name: 'FYP Football v1',
            status: 'supported', revision: 1, purpose: 'Legacy contract profile.',
            contract: { contract_id: legacy.contract_id, behavior_name: legacy.behavior,
                observations: { size: legacy.observations.size }, actions: { continuous_count: legacy.actions.continuous } },
            trainer: { algorithm: legacy.trainer_kind }, curriculum: [{ scene_path: legacy.scene }],
            execution_supported: true,
        }];
    }
    if (lstatSync(directory).isSymbolicLink() || !statSync(directory).isDirectory() ||
        !realpathSync(directory).startsWith(root + path.sep))
        throw new AtlasError('FYP policy catalogue is unsafe.', 'DRIVER_UNAVAILABLE');
    const ids = new Set<string>();
    const records = readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => {
        if (!/^[a-z0-9][a-z0-9-]{0,63}\.json$/.test(name) && name !== 'fyp-football-v1.json')
            throw new AtlasError('FYP policy catalogue contains an invalid file name.', 'DRIVER_UNAVAILABLE');
        const file = safeSource(workspace, `Training/policies/${name}`);
        if (statSync(file).size > 256 * 1024) throw new AtlasError('FYP policy record is oversized.', 'DRIVER_UNAVAILABLE');
        let record: any;
        try { record = JSON.parse(readFileSync(file, 'utf8')); }
        catch { throw new AtlasError('FYP policy record is unreadable.', 'DRIVER_UNAVAILABLE'); }
        if (!record || record.record_schema_version !== 1 || !POLICY_ID.test(record.policy_id ?? '') ||
            !['draft', 'supported', 'archived'].includes(record.status) || !Number.isInteger(record.revision) ||
            typeof record.display_name !== 'string' || !record.display_name.trim() ||
            !record.contract || typeof record.contract !== 'object' ||
            !record.contract.observations || !Array.isArray(record.contract.observations.channels) ||
            !record.contract.actions || !Array.isArray(record.contract.actions.channels) ||
            !record.actor || !Number.isInteger(record.actor.decision_period_physics_steps) ||
            !record.actor.network || !record.trainer || typeof record.trainer.settings !== 'object' ||
            !record.runtime || !record.artifacts || !Array.isArray(record.curriculum) ||
            (name !== `${record.policy_id}.json` && !(record.policy_id === DEFAULT_POLICY_ID && name === 'fyp-football-v1.json')))
            throw new AtlasError('FYP policy record does not match the supported schema.', 'DRIVER_UNAVAILABLE');
        if (ids.has(record.policy_id)) throw new AtlasError('FYP policy catalogue has a duplicate policy ID.', 'DRIVER_UNAVAILABLE');
        ids.add(record.policy_id);
        const executable = EXECUTABLE_POLICIES[record.policy_id];
        const observationsCoverContract = (() => {
            if (!Array.isArray(record.contract.observations.channels)) return false;
            const channels = [...record.contract.observations.channels].sort((a, b) => a.start - b.start);
            let next = 0;
            for (const channel of channels) {
                if (!Number.isInteger(channel.start) || !Number.isInteger(channel.size) || channel.size < 1 || channel.start !== next)
                    return false;
                next += channel.size;
            }
            return next === record.contract.observations.size;
        })();
        const actionsCoverContract = (() => {
            if (!Array.isArray(record.contract.actions.channels)) return false;
            const expectedBranches = executable?.branches ?? [];
            const actualBranches = record.contract.actions.discrete_branches ?? [];
            if (!Array.isArray(actualBranches) || actualBranches.length !== expectedBranches.length ||
                !expectedBranches.every((size, index) => actualBranches[index] === size)) return false;
            const channels: { index: number; kind?: string }[] = record.contract.actions.channels;
            const continuous = expectedBranches.length ? channels.filter(channel => channel.kind === 'continuous') : channels;
            const discrete = expectedBranches.length ? channels.filter(channel => channel.kind === 'discrete') : [];
            const ordered = (items: { index: number }[]) =>
                [...items].sort((a, b) => a.index - b.index).every((channel, index) => channel.index === index);
            return continuous.length === record.contract.actions.continuous_count &&
                discrete.length === expectedBranches.length && channels.length === continuous.length + discrete.length &&
                ordered(continuous) && ordered(discrete);
        })();
        const executionSupported = !!executable && record.status === 'supported' &&
            record.contract.contract_id === executable.contractId &&
            record.contract.behavior_name === executable.behavior &&
            record.contract.observations?.size === executable.observations &&
            record.contract.observations?.stacked_vectors === 1 &&
            record.contract.actions?.continuous_count === executable.actions &&
            record.trainer?.algorithm === executable.trainer &&
            record.trainer?.config_path === executable.config &&
            record.curriculum?.[0]?.scene_path === executable.scene &&
            record.actor?.decision_period_physics_steps === 5 &&
            record.actor?.memory === 'feed_forward' &&
            observationsCoverContract && actionsCoverContract;
        return { ...record, execution_supported: executionSupported };
    });
    if (!records.some(record => record.policy_id === DEFAULT_POLICY_ID))
        throw new AtlasError('FYP policy catalogue does not contain Football v1.', 'DRIVER_UNAVAILABLE');
    return records;
}

/** Separate, fail-closed ABIs. Each executable policy has an explicit runtime registration. */
export function fypManifest(workspace: Workspace, policyId = DEFAULT_POLICY_ID) {
    fypWorkspace(workspace);
    if (!POLICY_ID.test(policyId)) throw new AtlasError('Invalid FYP policy ID.', 'INVALID_ARGUMENT');
    const policies = fypPolicyRecords(workspace);
    const policy = policies.find(record => record.policy_id === policyId);
    if (!policy) throw new AtlasError('FYP policy was not found.', 'NOT_FOUND');
    let legacyData: any = null;
    let scenePath = policy.curriculum?.[0]?.scene_path;
    if (policy.execution_supported) {
        try {
            const executable = EXECUTABLE_POLICIES[policy.policy_id];
            if (!executable) throw new Error('Policy is not registered for execution');
            const config = readFileSync(safeSource(workspace, executable.config), 'utf8');
            if (!config.includes(`  ${executable.behavior}:`) ||
                !new RegExp(`trainer_type:\\s*${executable.trainer}\\b`).test(config))
                throw new Error('Trainer configuration does not match the registered policy');
            // Keep policy records and historical receipts on their original scene paths.
            const relocatedScene = executable.scene.replace('Assets/Football/Scenes/', 'Assets/Football/Scenes/Legacy/');
            scenePath = existsSync(path.join(workspace.rootPath, relocatedScene)) ? relocatedScene : executable.scene;
            const scene = readFileSync(safeSource(workspace, scenePath), 'utf8');
            const prefab = readFileSync(safeSource(workspace, 'Assets/Football/Prefabs/Player.prefab'), 'utf8');
            if (policy.policy_id === DEFAULT_POLICY_ID) {
                const file = safeSource(workspace, 'Training/atlas_contract.json');
                if (statSync(file).size > 32 * 1024) throw new Error('Oversized contract');
                legacyData = JSON.parse(readFileSync(file, 'utf8'));
                if (legacyData.contract_id !== executable.contractId ||
                    legacyData.behavior !== executable.behavior ||
                    legacyData.observations?.size !== executable.observations ||
                    legacyData.actions?.continuous !== executable.actions ||
                    legacyData.source_project !== 'affank1020/FYP' || legacyData.trainer_kind !== executable.trainer ||
                    legacyData.scene !== executable.scene)
                    throw new Error('Supported policy and runtime contract differ');
                const prefabTokens = [`VectorObservationSize: ${executable.observations}`,
                    `m_NumContinuousActions: ${executable.actions}`, `m_BehaviorName: ${executable.behavior}`];
                if (Number.isInteger(policy.actor?.decision_period_physics_steps))
                    prefabTokens.push(`DecisionPeriod: ${policy.actor.decision_period_physics_steps}`);
                if (!prefabTokens.every(token => prefab.includes(token)))
                    throw new Error('FYP prefab has a different observation/action contract');
            } else if (executable.branches) {
                const branchSizes = Buffer.alloc(4 * executable.branches.length);
                executable.branches.forEach((size, index) => branchSizes.writeInt32LE(size, 4 * index));
                const tokens = [`VectorObservationSize: ${executable.observations}`,
                    `m_NumContinuousActions: ${executable.actions}`, `BranchSizes: ${branchSizes.toString('hex')}`,
                    `m_BehaviorName: ${executable.behavior}`, `DecisionPeriod: ${policy.actor.decision_period_physics_steps}`];
                const possessionPrefab = 'Assets/Football/Prefabs/PossessionPlayer.prefab';
                safeSource(workspace, possessionPrefab);
                if (!tokens.every(token => scene.includes(token)) || policy.player_settings?.source_prefab !== possessionPrefab)
                    throw new Error('FYP possession scene has a different observation/action contract or player prefab');
            } else {
                const sceneOverrides = [
                    `propertyPath: m_BehaviorName\n      value: ${executable.behavior}`,
                    `propertyPath: m_BrainParameters.VectorObservationSize\n      value: ${executable.observations}`,
                ];
                if (!sceneOverrides.every(token => scene.includes(token)) ||
                    !prefab.includes(`m_NumContinuousActions: ${executable.actions}`) ||
                    !prefab.includes(`DecisionPeriod: ${policy.actor.decision_period_physics_steps}`))
                    throw new Error('FYP scene or shared prefab has a different policy ABI');
            }
        } catch (error) {
            if (error instanceof AtlasError) throw error;
            throw new AtlasError('FYP policy, runtime contract, or prefab is incompatible.', 'DRIVER_UNAVAILABLE');
        }
    }
    return {
        available: true, policy, policies,
        execution_supported: policy.execution_supported,
        contract: {
            contract_id: policy.contract.contract_id,
            behavior: policy.contract.behavior_name,
            observations: { size: policy.contract.observations?.size },
            actions: { continuous: policy.contract.actions?.continuous_count,
                discrete_branches: policy.contract.actions?.discrete_branches ?? [] },
            scene: scenePath ?? legacyData?.scene,
            trainer_kind: policy.trainer?.algorithm,
        },
        provenance: 'policy-record; execution support is checked separately from documentation',
    };
}

function bridge(workspace: Workspace) {
    fypManifest(workspace);
    return safeSource(workspace, 'Training/atlas_fyp.py');
}

function compactSelfPlayDiagnostic(result: any): any {
    const trace = result?.selfplay_trace;
    if (!trace) return result;
    if (!Array.isArray(trace.samples) || !trace.start ||
        ![0, 1].includes(trace.start.candidate_team))
        throw new AtlasError('FYP self-play diagnostic trace is malformed.', 'DRIVER_UNAVAILABLE');
    const candidateTeam = trace.start.candidate_team as number;
    const round = (value: number) => Number(value.toFixed(4));
    const compactSample = (sample: any) => {
        const observation = sample?.observation;
        if (!Array.isArray(observation) || observation.length !== 82 ||
            !observation.every((value: unknown) => typeof value === 'number' && Number.isFinite(value)))
            throw new AtlasError('FYP self-play diagnostic sample has an invalid observation.', 'DRIVER_UNAVAILABLE');
        const facingLength = Math.hypot(observation[22], observation[23]) || 1;
        const facingX = observation[22] / facingLength;
        const facingZ = observation[23] / facingLength;
        const sign = sample.team_id === candidateTeam ? 1 : -1;
        const x = observation[20] * 9;
        const z = observation[21] * 13;
        const ballX = x + observation[8] * 32 * facingZ + observation[10] * 32 * facingX;
        const ballZ = z - observation[8] * 32 * facingX + observation[10] * 32 * facingZ;
        const compact = { ...sample };
        delete compact.observation;
        return { ...compact, position: {
            x: round(x * sign), z: round(z * sign), fx: round(facingX * sign), fz: round(facingZ * sign),
            ballX: round(ballX * sign), ballZ: round(ballZ * sign),
        }, speed_mps: round(Math.hypot(observation[0] * 8, observation[1] * 8)) };
    };
    const selected = compactSample(trace.selected_sample);
    selected.observation = trace.selected_sample.observation;
    return { ...result, selfplay_trace: {
        ...trace, samples: trace.samples.map(compactSample),
        interactions: Array.isArray(trace.interactions) ? trace.interactions.map(compactSample) : [],
        selected_sample: selected,
    } };
}

async function python(workspace: Workspace, argv: string[]): Promise<any> {
    const file = bridge(workspace);
    const legacyHistory = argv[0] === 'runs' || argv[0] === 'evaluations';
    const diagnosticTrace = argv[0] === 'training-diagnostics' || argv[0] === 'evaluation-diagnostics';
    let stdout: string;
    try {
        ({ stdout } = await execFileAsync('python3', ['-B', file, ...argv], {
            cwd: workspace.rootPath, env: cleanEnv(), shell: false,
            // Trace samples include full observations; give one diagnostic episode a bounded 8 MiB response.
            maxBuffer: (legacyHistory ? 1536 : diagnosticTrace ? 8192 : 512) * 1024, timeout: 90_000,
        }));
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (legacyHistory && code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
            throw new AtlasError('This FYP history exceeds the legacy list size limit. Use football_fyp_history to read it in pages.', 'DRIVER_UNAVAILABLE');
        if (diagnosticTrace && code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
            throw new AtlasError('This FYP diagnostic trace exceeds the bounded 8 MiB output limit.', 'DRIVER_UNAVAILABLE');
        throw error;
    }
    let result: any;
    try { result = JSON.parse(stdout); }
    catch { throw new AtlasError('FYP driver returned invalid JSON.', 'DRIVER_UNAVAILABLE'); }
    if (!diagnosticTrace) return result;
    result = compactSelfPlayDiagnostic(result);
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') >= MAX_NODE_FRAME_BYTES - 64 * 1024)
        throw new AtlasError('FYP diagnostic response exceeds the bounded Node frame size.', 'DRIVER_UNAVAILABLE');
    return result;
}

async function historyOperation(workspace: Workspace, x: Input, command: string): Promise<unknown> {
    fypWorkspace(workspace);
    const invalid = (message: string) => new AtlasError(message, 'INVALID_ARGUMENT');
    if (command !== 'live' && (!x.policyId || !POLICY_ID.test(x.policyId))) throw invalid('A valid FYP policy is required.');
    if (x.limit !== undefined && x.limit > 50) throw invalid('FYP page size must be between 1 and 50.');
    if (command === 'history' && (!x.historyView || (x.historyView === 'evaluations') !== Boolean(x.runId)))
        throw invalid('Evaluation history requires a run ID. Other histories use just the policy.');
    if (command === 'episode-page' && Boolean(x.runId) === Boolean(x.evaluationId))
        throw invalid('Choose one training run or evaluation for episode history.');
    const args = [command];
    for (const [flag, value] of [['policy-id', x.policyId], ['view', x.historyView], ['run-id', x.runId],
        ['evaluation-id', x.evaluationId], ['limit', x.limit], ['cursor', x.cursor]] as const) {
        if (value !== undefined) args.push(`--${flag}=${value}`);
    }
    const file = safeSource(workspace, 'Training/fyp_history.py');
    let stdout: string;
    try {
        ({ stdout } = await execFileAsync('python3', ['-B', file, ...args], {
            cwd: workspace.rootPath, env: cleanEnv(), shell: false, maxBuffer: 512 * 1024, timeout: 20_000,
        }));
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (Number(code) === 4) throw invalid('The page cursor is invalid for this request. Start from the first page.');
        if (Number(code) === 3) throw new AtlasError('FYP receipt not found for the selected policy.', 'NOT_FOUND');
        throw new AtlasError('FYP history could not be read.', 'DRIVER_UNAVAILABLE');
    }
    try { return JSON.parse(stdout); }
    catch { throw new AtlasError('FYP history returned invalid JSON.', 'DRIVER_UNAVAILABLE'); }
}

function operationsDir(workspace: Workspace) {
    const root = realpathSync(workspace.rootPath);
    const state = path.join(root, '.atlas-fyp');
    if (existsSync(state) && (lstatSync(state).isSymbolicLink() ||
        realpathSync(state) !== state))
        throw new AtlasError('Unsafe FYP state directory.', 'INVALID_ARGUMENT');
    const directory = path.join(state, 'operations');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== directory)
        throw new AtlasError('Unsafe FYP operations directory.', 'INVALID_ARGUMENT');
    return directory;
}

function launch(workspace: Workspace, action: 'fyp_build' | 'fyp_train' | 'fyp_evaluate', argv: string[], runId?: string) {
    const file = bridge(workspace);
    const directory = operationsDir(workspace);
    const ticket = randomUUID();
    const outFile = path.join(directory, ticket + '.out');
    const errFile = path.join(directory, ticket + '.err');
    const out = openSync(outFile, 'wx', 0o600);
    const err = openSync(errFile, 'wx', 0o600);
    let pid: number | undefined;
    try {
        const child = spawn('python3', [file, ...argv], {
            cwd: workspace.rootPath, env: cleanEnv(), detached: true,
            shell: false, stdio: ['ignore', out, err],
        });
        child.on('error', error => {
            try { writeFileSync(errFile, String(error.message).slice(0, 1000)); } catch {}
        });
        pid = child.pid;
        if (!pid) throw new AtlasError('Unable to launch FYP driver.', 'DRIVER_UNAVAILABLE');
        child.unref();
    } finally { closeSync(out); closeSync(err); }
    writeFileSync(path.join(directory, ticket + '.json'),
        JSON.stringify({ ticket, action, run_id: runId ?? null, pid, started_at: new Date().toISOString() }),
        { flag: 'wx', mode: 0o600 });
    return { accepted: true, ticket, run_id: runId ?? null, action, status: 'launching',
        note: 'Accepted locally; inspect FYP run or operation status. This does not prove training or build success.' };
}

function safeReceiptText(file: string): string {
    if (!existsSync(file)) return '';
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024)
        throw new AtlasError('Unsafe or oversized FYP operation receipt.', 'INVALID_ARGUMENT');
    return readFileSync(file, 'utf8');
}

function taskStatus(workspace: Workspace, id: string) {
    if (!UUID.test(id)) throw new AtlasError('Invalid FYP ticket.', 'INVALID_ARGUMENT');
    const dir = operationsDir(workspace);
    const base = path.join(dir, id);
    if (!existsSync(base + '.json')) throw new AtlasError('FYP ticket not found.', 'NOT_FOUND');
    const info = JSON.parse(safeReceiptText(base + '.json'));
    if (info.ticket !== id || !['fyp_build','fyp_train','fyp_evaluate'].includes(info.action))
        throw new AtlasError('Invalid FYP operation receipt.', 'INVALID_ARGUMENT');
    const rawOutput = safeReceiptText(base + '.out');
    const output = rawOutput.slice(-4000);
    const error = safeReceiptText(base + '.err').slice(-4000);
    let result: any = null;
    // Parse the complete JSON line before bounding the text returned to the UI.
    // FYP evaluation receipts include policy and environment provenance and can
    // exceed the display tail, which otherwise hides their terminal state.
    try { result = JSON.parse(rawOutput.trim().split('\n').at(-1) ?? ''); } catch {}
    let alive = false;
    if (Number.isInteger(info.pid) && info.pid > 1) {
        try { process.kill(info.pid, 0); alive = true; } catch {}
    }
    return { ticket: id, action: info.action, run_id: info.run_id, result,
        status: result?.state === 'failed' ? 'failed' :
            result?.completed === true || result?.state === 'completed' ? 'completed' :
            alive ? 'running' : 'failed_or_unknown',
        output, error, note: result ? 'Completed command; assess resulting artifacts separately.' :
            'No completion receipt. Process status alone does not establish success.' };
}

export async function fypOperation(workspace: Workspace, x: Input): Promise<unknown> {
    switch (x.action) {
        case 'fyp_history': return historyOperation(workspace, x, 'history');
        case 'fyp_overview': return historyOperation(workspace, x, 'overview');
        case 'fyp_live': return historyOperation(workspace, x, 'live');
        case 'fyp_run_detail': return historyOperation(workspace, x, 'run-detail');
        case 'fyp_evaluation_detail': return historyOperation(workspace, x, 'evaluation-detail');
        case 'fyp_episode_page': return historyOperation(workspace, x, 'episode-page');
        case 'fyp_run_chart': return historyOperation(workspace, x, 'chart');
    }
    const policyArgs = x.policyId ? ['--policy-id', x.policyId] : [];
    if (x.action === 'fyp_policies') return fypPolicyRecords(workspace);
    if (x.action === 'fyp_manifest') return fypManifest(workspace, x.policyId ?? DEFAULT_POLICY_ID);
    const environmentArgs = x.environmentId ? ['--environment-id', x.environmentId] : [];
    const lessonArgs = x.possessionLesson ? ['--lesson', x.possessionLesson] : [];
    if (x.possessionLesson) {
        const lessons = fypPossessionLessons(x.policyId, x.environmentId);
        if (!lessons?.options.includes(x.possessionLesson))
            throw new AtlasError('For football-possession, choose intro, recovery, expanded or full with finish-from-possession, or stationary, moving or mixed with acquire-and-finish.', 'INVALID_ARGUMENT');
    }
    if (x.action === 'fyp_preflight') return python(workspace, ['preflight', ...policyArgs, ...environmentArgs]);
    if (x.action === 'fyp_runs') return python(workspace, ['runs', ...policyArgs]);
    if (x.action === 'fyp_run_metrics') {
        if (!x.runId || !/^fyp-[a-f0-9-]{36}$/.test(x.runId))
            throw new AtlasError('Valid FYP run ID required for metric history.', 'INVALID_ARGUMENT');
        const offset = x.episodeOffset ?? 0;
        const limit = x.episodeLimit ?? 50;
        if (!Number.isInteger(offset) || offset < 0 || offset > 2_000_000 ||
            !Number.isInteger(limit) || limit < 1 || limit > 100)
            throw new AtlasError('Invalid FYP episode page.', 'INVALID_ARGUMENT');
        return python(workspace, ['run-metrics', '--run-id', x.runId, '--episode-offset', String(offset),
            '--episode-limit', String(limit), ...policyArgs]);
    }
    if (x.action === 'fyp_checkpoint_note') {
        if (!x.runId || !/^fyp-[a-f0-9-]{36}$/.test(x.runId) || x.notes === undefined)
            throw new AtlasError('FYP checkpoint notes require a valid run ID and notes text.', 'INVALID_ARGUMENT');
        return python(workspace, ['checkpoint-note', '--run-id', x.runId, ...policyArgs, '--notes=' + x.notes]);
    }
    if (x.action === 'fyp_evaluation_diagnostics' || x.action === 'fyp_training_diagnostics') {
        const training = x.action === 'fyp_training_diagnostics';
        const id = training ? x.runId : x.evaluationId;
        const prefix = training ? 'fyp-' : 'fyp-eval-';
        if (!id?.startsWith(prefix) || !UUID.test(id.slice(prefix.length)))
            throw new AtlasError(training ? 'Valid FYP training run ID required.' : 'Valid FYP evaluation ID required.', 'INVALID_ARGUMENT');
        const episode = x.replayEpisode ?? 0;
        const observation = x.offset ?? 0;
        if (!Number.isInteger(episode) || episode < 0 || episode > 99 ||
            !Number.isInteger(observation) || observation < 0 || observation > 10000)
            throw new AtlasError('Invalid FYP diagnostic sample selection.', 'INVALID_ARGUMENT');
        return python(workspace, [training ? 'training-diagnostics' : 'evaluation-diagnostics', training ? '--run-id' : '--evaluation-id', id,
            '--episode-index', String(episode), '--observation-index', String(observation),
            ...(!training && x.episodeOffset ? ['--event-offset', String(x.episodeOffset)] : []), ...policyArgs]);
    }
    if (x.action === 'fyp_evaluations') return python(workspace, ['evaluations', ...policyArgs]);
    if (x.action === 'fyp_environments') return python(workspace, ['environments']);
    if (x.action === 'fyp_matchup_options') return python(workspace, ['matchup-options']);
    if (x.action === 'fyp_status') {
        if (!x.runId || !/^fyp-[a-f0-9-]{36}$/.test(x.runId))
            throw new AtlasError('Valid FYP run ID required.', 'INVALID_ARGUMENT');
        return python(workspace, ['status', '--run-id', x.runId, ...policyArgs]);
    }
    if (x.action === 'fyp_task_status') {
        if (!x.runId) throw new AtlasError('FYP task ticket required.', 'INVALID_ARGUMENT');
        return taskStatus(workspace, x.runId);
    }
    if (x.action === 'fyp_build') return launch(workspace, 'fyp_build', ['build', ...policyArgs]);
    if (x.action === 'fyp_train') {
        const mode = x.checkpointMode ?? 'fresh';
        if ((mode === 'fresh') !== (x.parentRunId === undefined))
            throw new AtlasError('Resume and transfer require a parent checkpoint. Fresh training has no parent.', 'INVALID_ARGUMENT');
        const checkpointArgs = ['--checkpoint-mode', mode];
        if (x.parentRunId) checkpointArgs.push('--parent-run-id', x.parentRunId);
        const steps = x.maxSteps;
        if (steps === undefined || !Number.isInteger(steps) || steps < 2048 || steps > 2_000_000 || x.seed === undefined)
            throw new AtlasError('FYP training requires a step budget from 2,048 to 2,000,000 and a seed.', 'INVALID_ARGUMENT');
        const timeScale = x.timeScale ?? 1;
        if (!Number.isFinite(timeScale) || timeScale < 1 || timeScale > 5)
            throw new AtlasError('FYP simulation scale must be between 1× and 5×.', 'INVALID_ARGUMENT');
        const readiness = await python(workspace, ['preflight', ...policyArgs, ...environmentArgs]);
        if (readiness?.ready_to_train !== true)
            throw new AtlasError('FYP preflight failed: configure the trainer and open the selected policy environment in Edit Mode. Atlas will start the learner; then press Play to connect.', 'DRIVER_UNAVAILABLE');
        const runId = 'fyp-' + randomUUID();
        return launch(workspace, 'fyp_train',
            ['train', '--run-id', runId, '--max-steps', String(steps),
                '--time-scale', String(timeScale), '--seed', String(x.seed), ...policyArgs, ...environmentArgs, ...checkpointArgs, ...lessonArgs], runId);
    }
    if (x.action === 'fyp_evaluate') {
        if (!x.runId || !/^fyp-[a-f0-9-]{36}$/.test(x.runId) ||
            x.episodes === undefined || x.episodes < 1 || x.episodes > 100 || x.seed === undefined)
            throw new AtlasError('FYP evaluation requires a completed run ID, 1–100 episodes and seed.', 'INVALID_ARGUMENT');
        if (x.policyId === 'football-direct-selfplay' && x.episodes % 2 !== 0)
            throw new AtlasError('3v3 evaluation requires an even episode count for paired side swaps.', 'INVALID_ARGUMENT');
        if (x.matchup && (x.policyId !== 'football-direct-selfplay' ||
            (x.environmentId && x.environmentId !== 'direct-selfplay-3v3')))
            throw new AtlasError('Team lineups are available only for Direct 3v3 self-play evaluation.', 'INVALID_ARGUMENT');
        const timeScale = x.timeScale ?? 1;
        if (!Number.isFinite(timeScale) || timeScale < 1 || timeScale > 5)
            throw new AtlasError('FYP simulation scale must be between 1× and 5×.', 'INVALID_ARGUMENT');
        const readiness = await python(workspace, ['preflight', ...policyArgs, ...environmentArgs]);
        if (readiness?.ready_to_train !== true)
            throw new AtlasError('FYP preflight failed: open the FYP training scene in Unity Edit Mode; stop Play Mode before requesting evaluation.', 'DRIVER_UNAVAILABLE');
        const evaluationId = 'fyp-eval-' + randomUUID();
        return launch(workspace, 'fyp_evaluate',
            ['evaluate', '--evaluation-id', evaluationId, '--run-id', x.runId,
                '--episodes', String(x.episodes), '--time-scale', String(timeScale), '--seed', String(x.seed),
                ...policyArgs, ...environmentArgs, ...lessonArgs,
                ...(x.matchup ? ['--matchup', JSON.stringify(x.matchup)] : [])], x.runId);
    }
    throw new AtlasError('Unsupported FYP operation.', 'INVALID_ARGUMENT');
}

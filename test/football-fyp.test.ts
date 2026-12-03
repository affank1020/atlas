import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { Workspace } from '../packages/protocol/src/workspace.js';
import { fypManifest, fypOperation } from '../apps/node/src/capabilities/football-fyp.js';
import { footballControl } from '../apps/node/src/capabilities/football.js';
import { workspaceOperationSchemas } from '../packages/protocol/src/workspace-operations.js';

async function writeLegacyFypFixture(root: string) {
    const scene = 'Assets/Football/Scenes/OpenGoalClose.unity';
    const files = {
        'Training/atlas_contract.json': JSON.stringify({
            contract_id: 'fyp-football-v1', behavior: 'FootballV1',
            observations: { size: 25 }, actions: { continuous: 8 },
            trainer_kind: 'poca', source_project: 'affank1020/FYP', scene,
        }),
        'Training/football_v1.yaml': 'behaviors:\n  FootballV1:\n    trainer_type: poca',
        'Assets/Football/Prefabs/Player.prefab': 'VectorObservationSize: 25\nm_NumContinuousActions: 8\nm_BehaviorName: FootballV1',
        [scene]: '%YAML 1.1',
    };
    await Promise.all(Object.entries(files).map(async ([filename, contents]) => {
        const file = path.join(root, filename);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, contents);
    }));
}

test('successor FYP contract is a separate 25/8 ABI and not a legacy generalist', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fyp-contract-'));
    const ws = { rootPath: root, name: 'FYP', kind: 'unity', status: 'active' } as Workspace;
    const write = async (filename: string, contents: string) => {
        const file = path.join(root, filename);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, contents);
    };
    try {
        await writeLegacyFypFixture(root);
        assert.equal((fypManifest(ws) as any).contract.behavior, 'FootballV1');
        assert.equal((fypManifest(ws) as any).contract.observations.size, 25);
        assert.equal((fypManifest(ws) as any).contract.actions.continuous, 8);
        const original = 'Assets/Football/Scenes/OpenGoalClose.unity';
        const relocated = 'Assets/Football/Scenes/Legacy/OpenGoalClose.unity';
        await mkdir(path.dirname(path.join(root, relocated)), { recursive: true });
        await rename(path.join(root, original), path.join(root, relocated));
        const movedManifest = fypManifest(ws);
        assert.equal(movedManifest.contract.scene, relocated);
        assert.equal(movedManifest.policy.curriculum[0].scene_path, original);
        await write('Training/atlas_fyp.py', 'import json, sys\nprint(json.dumps({"args": sys.argv[1:]}))\n');
        const noteRunId = 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
        const noteRequest = workspaceOperationSchemas.football_control.parse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11', action: 'fyp_checkpoint_note',
            runId: noteRunId, notes: 'note with spaces; echo should stay data',
        });
        assert.deepEqual(await fypOperation(ws, noteRequest), {
            args: ['checkpoint-note', '--run-id', noteRunId, '--notes=note with spaces; echo should stay data'],
        });
        const environmentsRequest = workspaceOperationSchemas.football_control.parse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11', action: 'fyp_environments',
        });
        assert.deepEqual(await fypOperation(ws, environmentsRequest), { args: ['environments'] });
        const diagnosticRequest = workspaceOperationSchemas.football_control.parse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11', action: 'fyp_evaluation_diagnostics',
            evaluationId: 'fyp-eval-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', replayEpisode: 1, offset: 5, policyId: 'football-v1',
        });
        assert.deepEqual(await fypOperation(ws, diagnosticRequest), { args: [
            'evaluation-diagnostics', '--evaluation-id', diagnosticRequest.evaluationId,
            '--episode-index', '1', '--observation-index', '5', '--policy-id', 'football-v1',
        ] });
        // Exercise the outer Node dispatcher too: nonzero saved-episode indexes
        // must not enter the legacy one-scenario inference replay validation.
        for (const episode of [0, 1, 7, 99]) {
            assert.deepEqual(await footballControl(ws, { ...diagnosticRequest, replayEpisode: episode }), { args: [
                'evaluation-diagnostics', '--evaluation-id', diagnosticRequest.evaluationId,
                '--episode-index', String(episode), '--observation-index', '5', '--policy-id', 'football-v1',
            ] });
        }
        await assert.rejects(footballControl(ws, { ...diagnosticRequest, replayEpisode: 100 }), (err: any) => err.code === 'INVALID_ARGUMENT');
        await assert.rejects(fypOperation(ws, { ...diagnosticRequest, replayEpisode: 100 }), (err: any) => err.code === 'INVALID_ARGUMENT');
        await assert.rejects(fypOperation(ws, { ...diagnosticRequest, evaluationId: 'eval_legacy' }), (err: any) => err.code === 'INVALID_ARGUMENT');
        const invalidNoteRequest = workspaceOperationSchemas.football_control.parse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11', action: 'fyp_checkpoint_note',
            runId: 'not-an-fyp-run', notes: 'no write expected',
        });
        await assert.rejects(fypOperation(ws, invalidNoteRequest), (err: any) => err.code === 'INVALID_ARGUMENT');
        await write('Training/atlas_contract.json', JSON.stringify({
            contract_id: 'football-generalist-v2', behavior: 'FootballGeneralistV2',
            observations: { size: 54 }, actions: { continuous: 5 },
            trainer_kind: 'ppo', source_project: 'affank1020/FYP',
            scene: 'Assets/Football/Scenes/OpenGoalClose.unity',
        }));
        assert.throws(() => fypManifest(ws), (err: any) => err.code === 'DRIVER_UNAVAILABLE');
        assert.throws(() => fypManifest({ ...ws, name: 'AI Football' } as Workspace),
            (err: any) => err.code === 'WORKSPACE_UNAVAILABLE');
    } finally { await rm(root, { recursive: true, force: true }); }
});

test('FYP possession and self-play support their hybrid ABI alongside the legacy scene', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fyp-possession-'));
    const ws = { rootPath: root, name: 'FYP', kind: 'unity', status: 'active' } as Workspace;
    const write = async (filename: string, contents: string) => {
        const file = path.join(root, filename);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, contents);
    };
    const continuous = (count: number) => Array.from({ length: count }, (_, index) => ({
        name: `continuous_${index}`, index, kind: 'continuous', range: [-1, 1], meaning: 'fixture',
    }));
    const legacyScene = 'Assets/Football/Scenes/Legacy/OpenGoalClose.unity';
    const possessionScene = 'Assets/Football/Scenes/FinishFromPossession.unity';
    const possessionChannels = [
        ...continuous(5),
        { name: 'sprint', index: 0, kind: 'discrete', range: [0, 1], meaning: 'fixture' },
        { name: 'ball_interaction', index: 1, kind: 'discrete', range: [0, 2], meaning: 'fixture' },
    ];
    const policyBase = {
        record_schema_version: 1, status: 'supported', revision: 1, purpose: 'fixture',
        actor: { decision_period_physics_steps: 5, memory: 'feed_forward', network: {} },
        runtime: {}, artifacts: {},
    };
    const v1 = {
        ...policyBase, policy_id: 'football-v1', display_name: 'Football V1',
        contract: {
            contract_id: 'fyp-football-v1', behavior_name: 'FootballV1',
            observations: { size: 25, stacked_vectors: 1, channels: [{ start: 0, size: 25 }] },
            actions: { continuous_count: 8, discrete_branches: [], channels: continuous(8) },
        },
        trainer: { algorithm: 'poca', config_path: 'Training/football_v1.yaml', settings: {} },
        curriculum: [{ scene_path: 'Assets/Football/Scenes/OpenGoalClose.unity' }],
    };
    const possession = {
        ...policyBase, policy_id: 'football-possession', display_name: 'Football Possession',
        contract: {
            contract_id: 'football-possession-observation', behavior_name: 'FootballPossession',
            observations: { size: 82, stacked_vectors: 1, channels: [{ start: 0, size: 82 }] },
            actions: { continuous_count: 5, discrete_branches: [2, 3], channels: possessionChannels },
        },
        trainer: { algorithm: 'poca', config_path: 'Training/football_possession.yaml', settings: {} },
        curriculum: [{ scene_path: possessionScene }],
        player_settings: { source_prefab: 'Assets/Football/Prefabs/PossessionPlayer.prefab' },
    };
    const sceneAbi = [
        'VectorObservationSize: 82', 'm_NumContinuousActions: 5', 'BranchSizes: 0200000003000000',
        'm_BehaviorName: FootballPossession', 'DecisionPeriod: 5',
    ].join('\n');
    const selfPlayScene = 'Assets/Football/Scenes/DirectSelfPlay3v3.unity';
    const selfPlay = {
        ...possession, policy_id: 'football-direct-selfplay', display_name: 'Direct 3v3 Self-Play',
        contract: { ...possession.contract, behavior_name: 'FootballDirectSelfPlay' },
        trainer: { ...possession.trainer, config_path: 'Training/football_direct_selfplay.yaml' },
        curriculum: [{ scene_path: selfPlayScene }],
    };
    try {
        await write('Training/policies/football-v1.json', JSON.stringify(v1));
        await write('Training/policies/football-possession.json', JSON.stringify(possession));
        await write('Training/atlas_contract.json', JSON.stringify({
            contract_id: 'fyp-football-v1', behavior: 'FootballV1',
            observations: { size: 25 }, actions: { continuous: 8 }, trainer_kind: 'poca',
            source_project: 'affank1020/FYP', scene: 'Assets/Football/Scenes/OpenGoalClose.unity',
        }));
        await write('Training/football_v1.yaml', 'behaviors:\n  FootballV1:\n    trainer_type: poca');
        await write('Training/football_possession.yaml', 'behaviors:\n  FootballPossession:\n    trainer_type: poca');
        await write('Assets/Football/Prefabs/Player.prefab',
            'VectorObservationSize: 25\nm_NumContinuousActions: 8\nm_BehaviorName: FootballV1\nDecisionPeriod: 5');
        await write('Assets/Football/Prefabs/PossessionPlayer.prefab', 'possession player fixture');
        await write(legacyScene, '%YAML 1.1');
        await write(possessionScene, sceneAbi);
        await write('Training/policies/football-direct-selfplay.json', JSON.stringify(selfPlay));
        await write(selfPlay.trainer.config_path, 'behaviors:\n  FootballDirectSelfPlay:\n    trainer_type: poca');
        await write(selfPlayScene, sceneAbi.replace('FootballPossession', 'FootballDirectSelfPlay'));

        const v1Manifest = fypManifest(ws, 'football-v1');
        assert.equal(v1Manifest.execution_supported, true);
        assert.equal(v1Manifest.contract.scene, legacyScene);

        const possessionManifest = fypManifest(ws, 'football-possession');
        assert.equal(possessionManifest.execution_supported, true);
        assert.equal(possessionManifest.contract.scene, possessionScene);
        assert.deepEqual(possessionManifest.contract.actions.discrete_branches, [2, 3]);
        const selfPlayManifest = fypManifest(ws, 'football-direct-selfplay');
        assert.equal(selfPlayManifest.execution_supported, true);
        assert.equal(selfPlayManifest.contract.scene, selfPlayScene);
        assert.deepEqual(selfPlayManifest.contract.actions, { continuous: 5, discrete_branches: [2, 3] });
        const oddEvaluation = workspaceOperationSchemas.football_control.parse({
            action: 'fyp_evaluate', workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11',
            runId: 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', policyId: 'football-direct-selfplay', episodes: 3, seed: 1101,
        });
        await assert.rejects(fypOperation(ws, oddEvaluation), /even episode count/);

        await write(possessionScene, sceneAbi.replace('BranchSizes: 0200000003000000', 'BranchSizes: 0200000002000000'));
        assert.throws(() => fypManifest(ws, 'football-possession'), (err: any) => err.code === 'DRIVER_UNAVAILABLE');
    } finally { await rm(root, { recursive: true, force: true }); }
});

test('FYP operation refuses missing source bridge and unsafe training arguments', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fyp-operations-'));
    const ws = { rootPath: root, name: 'FYP', kind: 'unity', status: 'active' } as Workspace;
    try {
        const req = workspaceOperationSchemas.football_control.safeParse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11',
            action: 'fyp_train', preset: 'pilot_100k', seed: 42, basePort: 5605,
        });
        assert.equal(req.success, true); // Protocol bounds shape; Node additionally allowlists presets.
        if (!req.success) throw new Error('FYP protocol rejected a typed request unexpectedly.');
        await assert.rejects(fypOperation(ws, req.data), (err: any) =>
            err.code === 'INVALID_ARGUMENT');
        assert.equal(workspaceOperationSchemas.football_control.safeParse({
            workspaceId: '861c6a57-2259-400a-9d03-20bc72942b11',
            action: 'fyp_train', command: '/bin/sh',
        }).success, false);
    } finally { await rm(root, { recursive: true, force: true }); }
});

test('FYP task status parses the complete receipt before clipping display output', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fyp-large-receipt-'));
    const ws = { rootPath: root, name: 'FYP', kind: 'unity', status: 'active' } as Workspace;
    const workspaceId = '861c6a57-2259-400a-9d03-20bc72942b11';
    const operate = (request: Record<string, unknown>) =>
        fypOperation(ws, workspaceOperationSchemas.football_control.parse(request));
    try {
        await writeLegacyFypFixture(root);
        await writeFile(path.join(root, 'Training/atlas_fyp.py'), [
            'import json, sys',
            'if sys.argv[1] == "preflight": print(json.dumps({"ready_to_train": True}))',
            'else: print(json.dumps({"state": "completed", "details": "x" * 8000}))',
        ].join('\n'));
        const { ticket } = await operate({ workspaceId, action: 'fyp_train', maxSteps: 2048, seed: 42 }) as { ticket: string };
        const statusRequest = { workspaceId, action: 'fyp_task_status', runId: ticket };
        type Status = { result?: { state: string; details: string }; status: string; output: string };
        let status = await operate(statusRequest) as Status;
        for (let attempts = 0; attempts < 50 && !status.result; attempts++) {
            await setTimeout(20);
            status = await operate(statusRequest) as Status;
        }
        assert.equal(status.status, 'completed');
        assert.equal(status.result?.state, 'completed');
        assert.equal(status.result?.details.length, 8000);
        assert.ok(status.output.length <= 4000);
    } finally { await rm(root, { recursive: true, force: true }); }
});

test('FYP possession operations pass the lesson to the bridge and reject cross-stage lessons', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fyp-lessons-'));
    const ws = { rootPath: root, name: 'FYP', kind: 'unity', status: 'active' } as Workspace;
    const workspaceId = '861c6a57-2259-400a-9d03-20bc72942b11';
    const runId = 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const input = { workspaceId, policyId: 'football-possession', seed: 63 };
    const operate = (request: Record<string, unknown>) => fypOperation(ws, workspaceOperationSchemas.football_control.parse(request));
    try {
        await writeLegacyFypFixture(root);
        await writeFile(path.join(root, 'Training/atlas_fyp.py'), [
            'import json, sys',
            'args = sys.argv[1:]',
            'print(json.dumps({"ready_to_train": True} if args[0] == "preflight" else {"state": "completed", "args": args}))',
        ].join('\n'));
        const training = { ...input, action: 'fyp_train', maxSteps: 2048, environmentId: 'finish-from-possession' };
        const evaluating = { ...input, action: 'fyp_evaluate', runId, episodes: 10, environmentId: 'acquire-and-finish' };
        await assert.rejects(operate({ ...training, possessionLesson: 'mixed' }), { code: 'INVALID_ARGUMENT' });
        await assert.rejects(operate({ ...evaluating, possessionLesson: 'recovery' }), { code: 'INVALID_ARGUMENT' });
        await assert.rejects(operate({ ...training, policyId: 'football-v1', possessionLesson: 'intro' }), { code: 'INVALID_ARGUMENT' });
        for (const [operation, lesson, command] of [[training, 'expanded', 'train'], [evaluating, 'moving', 'evaluate']] as const) {
            const { ticket } = await operate({ ...operation, possessionLesson: lesson }) as { ticket: string };
            const statusRequest = { workspaceId, action: 'fyp_task_status', runId: ticket };
            type Status = { result?: { args: string[] }; status: string };
            let status = await operate(statusRequest) as Status;
            for (let attempts = 0; attempts < 50 && !status.result; attempts++) {
                await setTimeout(20);
                status = await operate(statusRequest) as Status;
            }
            assert.equal(status.status, 'completed');
            assert.equal(status.result?.args[0], command);
            assert.deepEqual(status.result?.args.slice(-2), ['--lesson', lesson]);
        }
    } finally { await rm(root, { recursive: true, force: true }); }
});

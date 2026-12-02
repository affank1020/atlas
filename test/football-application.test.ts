import assert from 'node:assert/strict';
import test from 'node:test';
import { footballTrainingApplication, FootballTrainingService, FOOTBALL_PROJECT_ID } from '../apps/server/src/apps/football-training.js';
import { ApplicationRegistry } from '../apps/server/src/apps/registry.js';
import { workspaceSchemas } from '../apps/server/src/workspaces/contracts.js';
import { workspaceOperationSchemas } from '../packages/protocol/src/workspace-operations.js';

const workspace = { id: '861c6a57-2259-400a-9d03-20bc72942b11', projectId: FOOTBALL_PROJECT_ID, kind: 'unity', name: 'AI Football', status: 'active', nodeId: '330f7fa0-2aba-47ed-b33f-2933c29a43ac' };
const fypWorkspace = { ...workspace, id: 'f9d524ce-f070-4ed1-8f03-6e372cb5fdcb', name: 'FYP' };
function harness({ available = true, fail = false, includeFyp = false } = {}) {
    const invocations: any[] = [];
    const audits: any[] = [];
    const catalog = { getProject: async (id: string) => { assert.equal(id, FOOTBALL_PROJECT_ID); return { id }; } };
    const repository = { list: async (id: string) => { assert.equal(id, FOOTBALL_PROJECT_ID); return available ? (includeFyp ? [workspace, fypWorkspace] : [workspace]) : []; },
        audit: async (_ws: unknown, action: string, _client: string, meta: unknown) => { audits.push([action, meta]); } };
    const router = { execute: async (...args: any[]) => { invocations.push(args); if (fail) throw new Error('Node unavailable'); return { ok: true }; } };
    const apps = new ApplicationRegistry([footballTrainingApplication(new FootballTrainingService(catalog as any, repository as any, router as any))]);
    return { apps, invocations, audits };
}
test('football is attached only to the FYP project and registers typed MCP actions', () => {
    const { apps } = harness();
    assert.equal(apps.list(FOOTBALL_PROJECT_ID)[0].slug, 'football-training');
    assert.deepEqual(apps.list('c099839d-2d82-4ce0-956d-b098743a331d'), []);
    assert.ok(apps.hasTool('football_launch_training'));
    assert.ok(apps.hasTool('football_get_job_logs'));
});
test('validation actions are fixed, routed to the same bound Node, and audited', async () => {
    const { apps, invocations, audits } = harness();
    for (const name of ['football_validation_status', 'football_validate_python', 'football_validate_editor_gates', 'football_validate_physics_smoke']) {
        assert.ok(apps.hasTool(name));
        await apps.invoke(name, {});
    }
    assert.deepEqual(invocations.map(item => item[2].action),
        ['validation_status', 'validation_python', 'validation_editor', 'validation_physics']);
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 3);
    // The Application registry strips undeclared fields before dispatch.
    await apps.invoke('football_validate_python', { command: 'arbitrary' });
    assert.deepEqual(invocations[4][2], { projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id, action: 'validation_python' });
    assert.equal(invocations.length, 5);
});

test('football commands execute only on the bound Unity Node and audit intent', async () => {
    const { apps, invocations, audits } = harness();
    assert.deepEqual(await apps.invoke('football_launch_training', { drill: 'movement_v1', preset: 'smoke', arenas: 2, basePort: 5005, seed: 42 }), { ok: true });
    assert.equal(invocations[0][0].id, workspace.id);
    assert.equal(invocations[0][1], 'football_control');
    assert.deepEqual(invocations[0][2], { projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id, action: 'launch_headless', drill: 'movement_v1', preset: 'smoke', arenas: 2, basePort: 5005, seed: 42 });
    assert.equal(audits[0][0], 'application.football.requested');
    assert.equal(audits[1][0], 'application.football.completed');
    await apps.invoke('football_launch_training', { drill: 'ball_control_v1', preset: 'approach', arenas: 2, basePort: 5205, seed: 203 });
    assert.equal(invocations[1][2].preset, 'approach');
    // Safe registry-defined variants should not require regenerating the MCP enum.
    await apps.invoke('football_launch_training', { drill: 'ball_control_v1', preset: 'approach_wide', arenas: 2, basePort: 5270, seed: 919 });
    assert.equal(invocations[2][2].preset, 'approach_wide');
    await assert.rejects(apps.invoke('football_launch_training', { drill: '../other.py' }));
    await assert.rejects(apps.invoke('football_launch_training', { drill: 'ball_control_v1', preset: '../injection' }));
    assert.equal(invocations.length, 3);
});
test('an unbound or unavailable Unity Workspace cannot be used for training', async () => {
    const absent = harness({ available: false });
    await assert.rejects(absent.apps.invoke('football_list_jobs', {}), /Connect the legacy AI Football Unity Workspace/);
    const failed = harness({ fail: true });
    await assert.rejects(failed.apps.invoke('football_launch_training', { drill: 'movement_v1' }), /Node unavailable/);
    assert.equal(failed.audits[failed.audits.length - 1][0], 'application.football.failed');
});


test('football MCP tools accept only typed, workspace-scoped requests', () => {
    const scope = { projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id };
    for (const name of ['football_train', 'football_evaluate', 'football_training_status', 'football_evaluation_status', 'football_stop'] as const)
        assert.ok(Object.hasOwn(workspaceSchemas, name), name);
    assert.equal(workspaceSchemas.football_train.safeParse({ ...scope, drill: 'passing_v1', arenas: 2 }).success, true);
    assert.equal(workspaceSchemas.football_train.safeParse({ ...scope, drill: '../evil' }).success, false);
    assert.equal(workspaceSchemas.football_train.safeParse({ ...scope, drill: 'passing_v1', command: 'rm -rf' }).success, false);
    assert.equal(workspaceSchemas.football_evaluate.safeParse({ ...scope, policyId: 'policy_defending_v1_test', episodes: 100, seed: 123 }).success, true);
    assert.equal(workspaceSchemas.football_evaluate.safeParse({ ...scope, policyId: '../../bad' }).success, false);
    assert.equal(workspaceSchemas.football_stop.safeParse({ ...scope }).success, false);
    assert.equal(workspaceSchemas.football_evaluation_status.safeParse({ ...scope }).success, false);
    assert.equal((workspaceSchemas as any).football_control, undefined);
});
test('football evaluation is exposed through the Application typed tool registry', async () => {
    const { apps, invocations, audits } = harness();
    assert.ok(apps.hasTool('football_run_evaluation'));
    assert.ok(apps.hasTool('football_get_evaluation_status'));
    assert.ok(apps.hasTool('football_list_evaluations'));
    assert.ok(apps.hasTool('football_index_policy'));
    assert.ok(apps.hasTool('football_get_evaluation_detail'));
    await apps.invoke('football_get_evaluation_detail', { evaluationId: 'eval_20261010_110312_43efdc', offset: 0, limit: 100 });
    assert.deepEqual(invocations[0][2], { projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id, action: 'evaluation_detail', evaluationId: 'eval_20261010_110312_43efdc', offset: 0, limit: 100 });
    await assert.rejects(apps.invoke('football_get_evaluation_detail', { evaluationId: '../bad' }));
    await assert.rejects(apps.invoke('football_get_evaluation_detail', { evaluationId: 'eval_20261010_110312_43efdc', limit: 99999 }));
    invocations.length = 0;
    audits.length = 0;
    await apps.invoke('football_run_evaluation', { policyId: 'policy_passing_v1_test', episodes: 100, seed: 123 });
    assert.equal(invocations[0][1], 'football_control');
    assert.equal(invocations[0][2].action, 'evaluate');
    assert.equal(audits[0][0], 'application.football.requested');
});
test('baseline evaluations have typed controllers and a bounded replay index', async () => {
    const { apps, invocations, audits } = harness();
    assert.ok(apps.hasTool('football_run_baseline_evaluation'));
    await apps.invoke('football_run_baseline_evaluation', { baselineMode: 'forward', seed: 515, episodes: 20 });
    assert.equal(invocations[0][2].action, 'evaluate_baseline');
    assert.equal(invocations[0][2].baselineMode, 'forward');
    assert.equal(audits[0][0], 'application.football.requested');
    await assert.rejects(apps.invoke('football_run_baseline_evaluation', { baselineMode: '../script', episodes: 20, seed: 515 }));
    await assert.rejects(apps.invoke('football_run_baseline_evaluation', { baselineMode: 'random', episodes: 100, seed: 515, replayEpisode: 20001 }));
});


test('scheduler operations are registered, typed and audited through the bound Node', async () => {
    const { apps, invocations, audits } = harness();
    for (const [tool, input, operation] of [
        ['football_prebuild_training', { drill: 'movement_v1' }, 'prebuild_training'],
        ['football_training_resources', {}, 'training_resources'],
        ['football_recover_queue', {}, 'recover_queue'],
        ['football_resume_training', { runId: 'stopped_run', basePort: 65535 }, 'resume_training'],
    ] as const) {
        assert.ok(apps.hasTool(tool));
        await apps.invoke(tool, input);
        assert.equal(invocations.at(-1)[2].action, operation);
    }
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 3);
    await assert.rejects(apps.invoke('football_resume_training', { runId: '../escape' }));
});

test('generalist metadata is read-only and routed through the FYP workspace', async () => {
    const { apps, invocations, audits } = harness();
    assert.ok(apps.hasTool('football_generalist_manifest'));
    await apps.invoke('football_generalist_manifest', {});
    assert.equal(invocations[0][1], 'football_control');
    assert.equal(invocations[0][2].action, 'generalist_manifest');
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 0);
});

test('assessment reads and policy curation pass both Application and Node protocol validation', async () => {
    const { apps, invocations, audits } = harness();
    await apps.invoke('football_generalist_assessments', {});
    await apps.invoke('football_generalist_policy_update', { policyId: 'generalist-musiala-v1', displayName: 'Musiala', featured: true });
    assert.deepEqual(invocations.map((item: any[]) => item[2].action), ['generalist_assessments', 'generalist_policy_update']);
    for (const invocation of invocations) {
        assert.doesNotThrow(() => workspaceOperationSchemas.football_control.parse(invocation[2]));
    }
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 1);
    await assert.rejects(apps.invoke('football_generalist_policy_update', { policyId: '../escape', featured: true }));
    await assert.rejects(apps.invoke('football_generalist_policy_update', { policyId: 'generalist-musiala-v1', featured: 'yes' }));
    assert.equal(workspaceOperationSchemas.football_control.safeParse({
        projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id,
        action: 'generalist_assessments', command: 'arbitrary',
    }).success, false);
});

test('experiment reviews are typed, audited on write and never invoke promotion', async () => {
    const { apps, invocations, audits } = harness();
    await apps.invoke('football_generalist_reviews', {});
    await apps.invoke('football_generalist_review_update', {
        phase: 'g05', scenario: 's1-dribble-foot-touch-g05-v1', variant: 'FootV1',
        verdict: 'revise', note: 'The ball escaped on the left cut.', visualEvidence: 'Owner Watch seed 515 episode 2', runId: 'atlas-generalist-61a91798db31',
    });
    assert.deepEqual(invocations.map((item: any[]) => item[2].action), ['generalist_reviews', 'generalist_review_update']);
    for (const invocation of invocations) assert.doesNotThrow(() => workspaceOperationSchemas.football_control.parse(invocation[2]));
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 1);
    await assert.rejects(apps.invoke('football_generalist_review_update', {
        phase: 'g05', scenario: '../escape', variant: 'FootV1', verdict: 'adopt', note: 'Invalid',
    }));
});

test('canonical FYP tools route to FYP, never the first legacy Unity checkout', async () => {
    const { apps, invocations, audits } = harness({ includeFyp: true });
    const fypActions = [
        ['football_fyp_manifest', {}, 'fyp_manifest'],
        ['football_fyp_preflight', {}, 'fyp_preflight'],
        ['football_fyp_build', {}, 'fyp_build'],
        ['football_fyp_runs', {}, 'fyp_runs'],
        ['football_fyp_checkpoint_note', { runId: 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', notes: 'Inspect the close-range evaluation.' }, 'fyp_checkpoint_note'],
        ['football_fyp_environments', {}, 'fyp_environments'],
        ['football_fyp_evaluations', {}, 'fyp_evaluations'],
        ['football_fyp_evaluation_diagnostics', { evaluationId: 'fyp-eval-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', replayEpisode: 2, offset: 3 }, 'fyp_evaluation_diagnostics'],
        ['football_fyp_evaluate', { runId: 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', episodes: 10, seed: 64 }, 'fyp_evaluate'],
    ] as const;
    for (const [tool, input, action] of fypActions) {
        assert.ok(apps.hasTool(tool));
        await apps.invoke(tool, input);
        const invocation = invocations.at(-1);
        assert.equal(invocation[0].id, fypWorkspace.id);
        assert.equal(invocation[2].workspaceId, fypWorkspace.id);
        assert.equal(invocation[2].action, action);
        assert.doesNotThrow(() => workspaceOperationSchemas.football_control.parse(invocation[2]));
    }
    await apps.invoke('football_generalist_manifest', {});
    assert.equal(invocations.at(-1)[0].id, workspace.id);
    assert.equal(audits.filter(a => a[0] === 'application.football.requested').length, 3);
    await assert.rejects(apps.invoke('football_fyp_checkpoint_note', {
        runId: 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', notes: 'x'.repeat(20_001),
    }));
    assert.equal(apps.hasTool('football_fyp_train'), true);
    await apps.invoke('football_fyp_train', { checkpointMode: 'transfer',
        parentRunId: 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', environmentId: 'open-goal-varied',
        maxSteps: 250_000, seed: 63 });
    const continuation = invocations.at(-1);
    assert.equal(continuation[0].id, fypWorkspace.id);
    assert.equal(continuation[2].action, 'fyp_train');
    assert.equal(continuation[2].checkpointMode, 'transfer');
    assert.equal(continuation[2].environmentId, 'open-goal-varied');
    assert.doesNotThrow(() => workspaceOperationSchemas.football_control.parse(continuation[2]));
    await assert.rejects(apps.invoke('football_fyp_train', { maxSteps: 0, seed: 63 }));
});

test('FYP operations refuse to silently fall back to the legacy Unity workspace', async () => {
    const { apps } = harness();
    await assert.rejects(apps.invoke('football_fyp_manifest', {}), /Register the new FYP Unity checkout/);
    await assert.rejects(apps.invoke('football_fyp_build', {}), /Register the new FYP Unity checkout/);
});

test('FYP training and evaluation tools forward both stages of possession lessons', async () => {
    const { apps, invocations } = harness({ includeFyp: true });
    const runId = 'fyp-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    for (const [environmentId, lessons] of [
        ['finish-from-possession', ['intro', 'recovery', 'expanded', 'full']],
        ['acquire-and-finish', ['stationary', 'moving', 'mixed']],
    ] as const) {
        for (const possessionLesson of lessons) {
            const input = { policyId: 'football-possession', environmentId, possessionLesson, seed: 63 };
            await apps.invoke('football_fyp_train', { ...input, maxSteps: 2048 });
            assert.equal(workspaceOperationSchemas.football_control.parse(invocations.at(-1)[2]).possessionLesson, possessionLesson);
            await apps.invoke('football_fyp_evaluate', { ...input, runId, episodes: 10 });
            assert.equal(workspaceOperationSchemas.football_control.parse(invocations.at(-1)[2]).possessionLesson, possessionLesson);
        }
    }
    await assert.rejects(apps.invoke('football_fyp_evaluate', { possessionLesson: 'unknown', runId, episodes: 10, seed: 63 }));
});

import { AtlasError } from '../shared/errors.js';
import type { CoreService } from '../core/service.js';
import type { WorkspaceRepository } from '../workspaces/repository.js';
import type { NodeRouter } from '../nodes/router.js';
import type { Workspace } from '../workspaces/model.js';
import { z } from 'zod';
import { fypPossessionLesson } from '@atlas/protocol/workspace-operations';
import { fypMatchup } from '@atlas/protocol/fyp-matchup';
import type { ApplicationDefinition, ApplicationTool } from './registry.js';

export const FOOTBALL_PROJECT_ID = 'ce09dbe0-0755-4bd8-9376-e4a3152d59f7';
const runId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
const policyId = z.string().regex(/^policy_[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
const evaluationId = z.string().regex(/^eval_[A-Za-z0-9_]{1,74}$/);
const fypPolicyId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const fypRunId = z.string().regex(/^fyp-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const fypEvaluationId = z.string().regex(/^fyp-eval-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const drill = runId;
const integer = z.number().int();
const fypPage = { limit: integer.min(1).max(50).optional(), cursor: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/).optional() };
const possessionLesson = fypPossessionLesson.optional().describe(
    'Requires policyId football-possession. Set environmentId to finish-from-possession (Stage 1A) for intro, recovery, expanded or full, or acquire-and-finish (Stage 1B) for stationary, moving or mixed.',
);

export class FootballTrainingService {
    constructor(
        private readonly catalog: Pick<CoreService, 'getProject'>,
        private readonly repository: Pick<WorkspaceRepository, 'list' | 'audit'>,
        private readonly router: Pick<NodeRouter, 'execute'>,
    ) {}
    async call(action: string, input: Record<string, unknown> = {}) {
        await this.catalog.getProject(FOOTBALL_PROJECT_ID);
        const available = await this.repository.list(FOOTBALL_PROJECT_ID);
        // FYP is the canonical successor, but legacy workflows must keep their old
        // 54/5 and 54/7 workspace. Never select the first active Unity checkout.
        const fyp = action.startsWith('fyp_');
        const workspace = available.find((ws: Workspace) => ws.kind === 'unity' && ws.status === 'active' &&
            (fyp ? ws.name === 'FYP' : ws.name !== 'FYP'));
        if (!workspace) throw new AtlasError(fyp
            ? 'Register the new FYP Unity checkout on the Mac before using FYP v1 tools.'
            : 'Connect the legacy AI Football Unity Workspace to inspect historical results.', 'WORKSPACE_UNAVAILABLE');
        const start = ['fyp_build', 'fyp_train', 'fyp_evaluate', 'fyp_checkpoint_note', 'generalist_stop', 'generalist_package', 'generalist_train', 'generalist_evaluate', 'generalist_baseline', 'generalist_watch', 'generalist_policy_update', 'generalist_review_update', 'prebuild_training', 'recover_queue', 'resume_training', 'launch_headless', 'evaluate', 'evaluate_baseline', 'watch_policy', 'watch_live', 'validation_python', 'validation_editor', 'validation_physics'].includes(action);
        const stop = action === 'stop_job';
        const metadata = { action, activityKind: start || stop || action === 'index_policy' ? 'mutation' : 'inspection',
            ...(typeof input.runId === 'string' ? { runId: input.runId } : {}),
            ...(typeof input.drill === 'string' ? { drill: input.drill } : {}) };
        // Record intent before dispatching potentially long-running local work.
        if (start || stop || action === 'index_policy')
            await this.repository.audit(workspace, 'application.football.requested', 'Football Training', metadata);
        try {
            const response = await this.router.execute(workspace, 'football_control',
                { projectId: FOOTBALL_PROJECT_ID, workspaceId: workspace.id, action, ...input });
            await this.repository.audit(workspace, 'application.football.completed', 'Football Training', { ...metadata, outcome: 'accepted' });
            return response;
        } catch (error) {
            await this.repository.audit(workspace, 'application.football.failed', 'Football Training', { ...metadata, outcome: 'failed' }).catch(() => undefined);
            throw error;
        }
    }
}

export function footballTrainingApplication(service: Pick<FootballTrainingService, 'call'>): ApplicationDefinition {
    const action = (name: string, description: string, inputSchema: ApplicationTool['inputSchema'], operation: string): ApplicationTool =>
        ({ name, description, inputSchema, invoke: x => service.call(operation, z.object(inputSchema).strict().parse(x)) });
    return {
        type: 'football-training', slug: 'football-training', projectId: FOOTBALL_PROJECT_ID,
        name: 'Football Training', description: 'Inspect Unity ML-Agents runs, evaluations and policies on your connected Mac.',
        tools: [
            action('football_fyp_policies', 'List documented FYP policy plans. Each policy has its own run history; the Unity session and environment catalogue stay shared.', {}, 'fyp_policies'),
            action('football_fyp_manifest', 'Read one FYP policy plan, its observation/action contract, curriculum, runtime requirements and execution support.', { policyId: fypPolicyId.optional() }, 'fyp_manifest'),
            action('football_fyp_preflight', 'Check the selected policy against the global FYP Unity Editor heartbeat and environment catalogue.', { policyId: fypPolicyId.optional(), environmentId: fypPolicyId.optional() }, 'fyp_preflight'),
            action('football_fyp_train', 'Train fresh, resume with additional steps, or transfer a compatible checkpoint to a selected curriculum environment. For possession, fresh and transfer default to intro in Stage 1A and stationary in Stage 1B. Resume preserves the original lesson.', {
                policyId: fypPolicyId.optional(), environmentId: fypPolicyId.optional(),
                possessionLesson,
                checkpointMode: z.enum(['fresh', 'resume', 'transfer']).default('fresh'), parentRunId: fypRunId.optional(),
                maxSteps: integer.min(2048).max(2_000_000), seed: integer.min(0).max(2147483647),
                timeScale: z.number().min(1).max(5).optional() }, 'fyp_train'),
            action('football_fyp_build', 'Optionally build the player required by the selected FYP policy.', { policyId: fypPolicyId.optional() }, 'fyp_build'),
            action('football_fyp_runs', 'List durable training receipts for one selected policy.', { policyId: fypPolicyId.optional() }, 'fyp_runs'),
            action('football_fyp_history', 'Page newest-first FYP activity, checkpoints, or evaluations for one run. Use next_cursor with the same filters and page size.', {
                policyId: fypPolicyId, historyView: z.enum(['activity', 'checkpoints', 'evaluations']), runId: fypRunId.optional(), ...fypPage }, 'fyp_history'),
            action('football_fyp_overview', 'Read FYP training, checkpoint and evaluation counts for one policy.', { policyId: fypPolicyId }, 'fyp_overview'),
            action('football_fyp_live', 'Read live operation summaries for the shared FYP Editor.', {}, 'fyp_live'),
            action('football_fyp_run_detail', 'Read one FYP training receipt and its checkpoint note by ID.', { policyId: fypPolicyId, runId: fypRunId }, 'fyp_run_detail'),
            action('football_fyp_evaluation_detail', 'Read one FYP evaluation receipt by ID, with diagnostics metadata and saved provenance.', {
                policyId: fypPolicyId, evaluationId: fypEvaluationId }, 'fyp_evaluation_detail'),
            action('football_fyp_episode_page', 'Page every recorded per-episode outcome and metric for exactly one FYP training run or evaluation. Use next_cursor with the same filters and page size. For sampled state, policy actions, events and observation vectors, call football_fyp_training_diagnostics for a run or football_fyp_evaluation_diagnostics for an evaluation.', {
                policyId: fypPolicyId, runId: fypRunId.optional(), evaluationId: fypEvaluationId.optional(), ...fypPage }, 'fyp_episode_page'),
            action('football_fyp_run_chart', 'Read bounded reward chart points for one FYP training run.', { policyId: fypPolicyId, runId: fypRunId }, 'fyp_run_chart'),
            action('football_fyp_run_metrics', 'Read bounded trainer progress, reward graph points and a page of per-episode reward breakdowns for one FYP run.', {
                policyId: fypPolicyId.optional(), runId, episodeOffset: integer.min(0).max(2_000_000).optional(), episodeLimit: integer.min(1).max(100).optional() }, 'fyp_run_metrics'),
            action('football_fyp_checkpoint_note', 'Save freeform notes on one verified FYP checkpoint export.', {
                policyId: fypPolicyId.optional(), runId, notes: z.string().max(20_000) }, 'fyp_checkpoint_note'),
            action('football_fyp_environments', 'Read the Unity-authored, versioned FYP environment catalogue with setup, episode rules, rewards and scene modifiers.', {}, 'fyp_environments'),
            action('football_fyp_matchup_options', 'List compatible Direct 3v3 checkpoint references and versioned baselines for the team selectors.', {}, 'fyp_matchup_options'),
            action('football_fyp_evaluate', 'Run a bounded seeded checkpoint evaluation inside the open FYP Unity Editor. Start with the FYP scene in Edit Mode, then press Play. A player build is optional. Possession evaluation defaults to full in Stage 1A and mixed in Stage 1B.', {
                policyId: fypPolicyId.optional(), runId, environmentId: fypPolicyId.optional(),
                possessionLesson,
                matchup: fypMatchup.optional(),
                episodes: integer.min(1).max(100), timeScale: z.number().min(1).max(5).optional(),
                seed: integer.min(0).max(2147483647) }, 'fyp_evaluate'),
            action('football_fyp_evaluation_diagnostics', 'Read hash-verified diagnostics for one zero-based FYP evaluation episode. Possession evaluations include sampled world states, actions, events and observations. Direct 3v3 self-play evaluations include sampled per-agent trajectories reconstructed from observations, action and movement timelines, interaction requests and observations. Use episodeOffset to page possession events or self-play interaction requests and offset to select an observation sample; use football_fyp_episode_page to page evaluation metrics.', {
                policyId: fypPolicyId.optional(), evaluationId: fypEvaluationId,
                replayEpisode: integer.min(0).max(99).optional(), offset: integer.min(0).max(10000).optional(),
                episodeOffset: integer.min(0).max(2_000_000).optional().describe('Starting event or interaction index within the selected evaluation episode') }, 'fyp_evaluation_diagnostics'),
            action('football_fyp_training_diagnostics', 'Read verified behaviour diagnostics for one recorded episode of a FYP training run.', {
                policyId: fypPolicyId.optional(), runId: fypRunId,
                replayEpisode: integer.min(0).max(99).optional(), offset: integer.min(0).max(10000).optional() }, 'fyp_training_diagnostics'),
            action('football_fyp_evaluations', 'List source-pinned evaluations for one selected policy.', { policyId: fypPolicyId.optional() }, 'fyp_evaluations'),
            action('football_fyp_status', 'Read a selected policy training run receipt.', { policyId: fypPolicyId.optional(), runId }, 'fyp_status'),
            action('football_fyp_task_status', 'Inspect a bounded FYP build or training operation receipt.', { runId: z.string().uuid() }, 'fyp_task_status'),
            action('football_generalist_manifest', 'Read versioned generalist policy contract, curriculum and scenario definitions from the connected Unity workspace. Read-only; no build or training.', {}, 'generalist_manifest'),
            action('football_generalist_runs', 'Discover canonical generalist training receipts, including runs launched outside Atlas. Unknown state is not treated as success.', {}, 'generalist_runs'),
            action('football_generalist_run_detail', 'Read bounded live trainer output, checkpoints and metadata for a discovered generalist run.', { runId }, 'generalist_run_detail'),
            action('football_generalist_evaluation_detail', 'Read saved generalist evaluation outcomes and paginated episodes.', { runId: z.string().uuid(), offset: integer.min(0).max(10000).default(0), limit: integer.min(1).max(200).default(100) }, 'generalist_evaluation_detail'),
            action('football_generalist_policies', 'Discover only explicitly registered generalist policy metadata; no inferred compatibility.', {}, 'generalist_policies'),
            action('football_generalist_assessments', 'Read grouped, provisional skill evidence from saved held-out policy evaluations.', {}, 'generalist_assessments'),
            action('football_generalist_policy_update', 'Set a friendly policy name or feature a saved policy without modifying model identity or weights.',
                { policyId: runId, displayName: z.string().min(1).max(64).optional(), featured: z.boolean().optional() }, 'generalist_policy_update'),
            action('football_generalist_activity', 'Read generalist evaluation, baseline and watch receipts.', {}, 'generalist_activity'),
            action('football_generalist_reviews', 'Read recorded human experiment reviews and linked evidence.', {}, 'generalist_reviews'),
            action('football_generalist_review_update', 'Record one human experiment verdict with existing run or inference evidence; does not promote a policy.',
                { phase: z.enum(['g05','g1','g2','g3','g4','g5']), scenario: drill, variant: z.string().min(1).max(80), verdict: z.enum(['pending','keep','adopt','revise','stop']), note: z.string().min(1).max(2000), visualEvidence: z.string().min(1).max(300).optional(),
                    policyId: runId.optional(), runId: runId.optional(), evaluationTicket: z.string().uuid().optional(), watchTicket: z.string().uuid().optional(),
                    contractSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(), scenarioSha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }, 'generalist_review_update'),
            action('football_generalist_status', 'Inspect a generalist operation receipt.', { runId: z.string().uuid() }, 'generalist_status'),
            action('football_generalist_package', 'Register a completed generalist ONNX run as a hashed Unity policy bundle without restarting training.', { runId }, 'generalist_package'),
            action('football_generalist_stop', 'Request a graceful interrupt of an Atlas-owned generalist training process group.', { runId: z.string().uuid() }, 'generalist_stop'),
            action('football_generalist_train', 'Start one generalist PPO learner with an allowlisted scenario and preset.', { scenario: drill, preset: z.enum(['smoke', 'pilot_50k', 'pilot_100k']), seed: integer.min(0).max(2147483647), arenas: integer.min(1).max(16), basePort: integer.min(1024).max(65519), initializeFromRunId: runId.optional() }, 'generalist_train'),
            action('football_generalist_evaluate', 'Evaluate a compatible provenance-checked generalist policy.', { policyId: runId, scenario: drill, seed: integer.min(0).max(2147483647), episodes: integer.min(1).max(10000) }, 'generalist_evaluate'),
            action('football_generalist_baseline', 'Evaluate the scripted generalist baseline with a stamped Unity runner.', { scenario: drill, seed: integer.min(0).max(2147483647), episodes: integer.min(1).max(10000) }, 'generalist_baseline'),
            action('football_generalist_watch', 'Open a compatible provenance-checked generalist policy in Unity.', { policyId: runId, scenario: drill, seed: integer.min(0).max(2147483647), arenas: integer.min(1).max(16) }, 'generalist_watch'),
            action('football_list_drills', 'List available football training drills and trainer contracts.', {}, 'drills'),
            action('football_prebuild_training', 'Build and verify a cached Unity player while training is idle. Poll the launch receipt. Never launches PPO.', { drill }, 'prebuild_training'),
            action('football_training_resources', 'Read owner-configured admission budgets, host usage and queue health.', {}, 'training_resources'),
            action('football_recover_queue', 'Restart the durable queue dispatcher; its kernel lock prevents duplicate dispatch.', {}, 'recover_queue'),
            action('football_resume_training', 'Resume a verified checkpoint using its original immutable config, player and training environment.', { runId, basePort: integer.min(1024).max(65535).optional() }, 'resume_training'),
            action('football_list_jobs', 'Read active and past headless football training jobs.', {}, 'jobs'),
            action('football_get_job_logs', 'Read bounded trainer logs for one headless training job.', { runId, lines: integer.min(1).max(200).optional() }, 'job_logs'),
            action('football_list_policies', 'List indexed exported football policies.', {}, 'policies'),
            action('football_launch_training', 'Queue an independent policy on the Mac using a prebuilt player and resource admission. Multiple arenas share that one policy. Returns a receipt, not trainer success.', { drill, preset: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/).default('smoke'), arenas: integer.min(1).max(65535).default(1), basePort: integer.min(1024).max(65535).default(5005), seed: integer.min(0).max(2147483647).default(42) }, 'launch_headless'),
            action('football_get_launch_status', 'Read the bounded receipt/log for a previously submitted training launch.', { runId }, 'launch_status'),
            action('football_stop_training', 'Request graceful stop of a verified running headless football training job.', { runId }, 'stop_job'),
            action('football_index_policy', 'Index exported ONNX policy artifacts from a completed football training run.', { runId }, 'index_policy'),
            action('football_list_evaluations', 'List saved model evaluations.', {}, 'evaluations'),
            action('football_get_evaluation_detail', 'Read bounded measured per-episode evaluation diagnostics and summary for a completed evaluation.', { evaluationId, offset: integer.min(0).max(10000).default(0), limit: integer.min(1).max(200).default(100) }, 'evaluation_detail'),
            action('football_run_evaluation', 'Start seeded policy inference evaluation on connected Mac. Returns a receipt.', { policyId, episodes: integer.min(1).max(10000).default(100), seed: integer.min(0).max(2147483647).default(123), replayEpisode: integer.min(0).max(10000).optional(), evaluationStage: z.union([z.literal(1), z.literal(2)]).optional() }, 'evaluate'),
            action('football_run_baseline_evaluation', 'Run zero/random/forward/scripted Stage-1 controller in the same Unity physics harness, with reproducible scenarios.', { baselineMode: z.enum(['zero', 'random', 'forward', 'scripted']), episodes: integer.min(1).max(10000).default(100), seed: integer.min(0).max(2147483647).default(123), replayEpisode: integer.min(0).max(10000).optional() }, 'evaluate_baseline'),
            action('football_get_evaluation_status', 'Inspect evaluation progress and completion receipt.', { runId }, 'evaluation_status'),
            action('football_list_viewers', 'List local Mac viewer sessions, including live telemetry and policy playback.', {}, 'viewer_sessions'),
            action('football_watch_live', 'Open a graphical viewer of telemetry from a running training job on the connected Mac; does not modify training.', { runId }, 'watch_live'),
            action('football_open_policy_viewer', 'Open a selected indexed ONNX policy in a graphical Unity viewer on the connected Mac.', { policyId, arenas: integer.min(1).max(16).default(1), seed: integer.min(0).max(2147483647).default(42) }, 'watch_policy'),
            action('football_get_viewer_launch_status', 'Inspect asynchronous Mac graphical viewer launch progress.', { runId }, 'viewer_launch_status'),
            action('football_plan_evaluation', 'Build a dry-run evaluation plan for an indexed policy; does not execute an evaluation.', { policyId, episodes: integer.min(1).max(10000).default(100), seed: integer.min(0).max(2147483647).default(42) }, 'evaluation_plan'),
            action('football_validation_status', 'Read recent Mac validation receipts and permissions.', {}, 'validation_status'),
            action('football_validate_python', 'Run a fixed Python regression suite on the Mac and store evidence.', {}, 'validation_python'),
            action('football_validate_editor_gates', 'Run four fixed Unity Editor predicate gates if locally approved and Editor idle.', {}, 'validation_editor'),
            action('football_validate_physics_smoke', 'Run opt-in Play Mode shared Rigidbody collision and goal smoke; not an agent evaluation.', {}, 'validation_physics'),
        ],
    };
}

import type { FypPossessionLesson } from '@atlas/protocol/fyp-possession';
import type { FypMatchupReceipt } from '@atlas/protocol/fyp-matchup';
import type { FypPolicy } from './FypPolicyPage';
import type { ReactNode } from 'react';
import { matchupControllerLabel } from './FypMatchupSelector';
import { FypPagination, FypReadMessage, useFypPage, useFypRead } from './fypHistory';
import { FypBehaviourDiagnostics, FypEvaluationDiagnostics, type BehaviourDiagnostics, type EvaluationDiagnostics, type PossessionDiagnostics } from './FypEvaluationDiagnostics';
import type { SelfPlayDiagnostics } from './FypSelfPlayDiagnostics';
import { FypEnvironmentCard, type FypEnvironment } from './FypEnvironmentCatalog';

type Objective = 'NONE' | 'MOVE_TO';
type ObjectiveMetrics = Partial<Record<Objective, { episodes: number; successes: number; success_rate: number }>>;
type Episode = { sequence?: number; index?: number; episode?: number; seed?: number; goals?: number; elapsed_seconds?: number; outcome?: string; trainer_connected?: boolean;
    time_cost_reward?: number; approach_progress_reward?: number; acquisition_reward?: number; goal_progress_reward?: number;
    terminal_reward?: number; reward_total?: number; terminal_reward_type?: string;
    objective_type?: Objective; objective_success?: boolean; initial_ball_distance_m?: number; initial_ball_speed_mps?: number;
    initial_target_distance_m?: number; initial_ball_target_angle_deg?: number; possession_start?: string;
    first_acquisition_seconds?: number; kick_attempts?: number; applied_kicks?: number; sprint_seconds?: number; reacquisitions?: number };
type TrainingMetric = { step: number; elapsed_seconds: number; mean_reward: number; mean_group_reward: number };
export type FypRunSummary = {
    run_id: string; preset: string; steps: number; steps_completed?: number; episodes_completed?: number;
    goals_scored?: number; mean_reward?: number | null; seed: number; state: string; policy_id?: string;
    training_number?: number; checkpoint_number?: number; exported_model?: boolean; checkpoint_exported?: boolean;
    environment_reference?: string; notes?: string; started_at?: string; finished_at?: string;
};
export type FypRun = FypRunSummary & {
    checkpoint_mode?: 'fresh' | 'resume' | 'transfer'; parent_run_id?: string | null;
    possession_lesson?: FypPossessionLesson;
    parent_checkpoint_number?: number | null; starting_step?: number; additional_steps?: number;
    source_sha256: string; time_scale?: number; mean_episode_seconds?: number | null;
    policy_revision?: number; policy_record_sha256?: string; policy_snapshot?: FypPolicy;
    environment?: FypEnvironment; model_sha256?: string | null; checkpoint_sha256?: string | null;
    diagnostics?: BehaviourDiagnostics;
    objective_metrics?: ObjectiveMetrics;
    exit_code?: number | null; error?: string;
};
export type FypEvaluationSummary = {
    evaluation_id: string; training_run_id: string; state: string; requested_episodes: number;
    policy_id?: string; evaluation_number?: number; episodes_completed?: number; goals_scored?: number;
    goal_rate?: number; seed?: number; started_at?: string; finished_at?: string; environment_reference?: string;
};
export type FypEvaluation = FypEvaluationSummary & {
    policy_revision?: number; policy_record_sha256?: string; policy_snapshot?: FypPolicy;
    possession_lesson?: FypPossessionLesson;
    diagnostics?: EvaluationDiagnostics; time_scale?: number; evaluation_environment?: FypEnvironment;
    possession_diagnostics?: PossessionDiagnostics;
    selfplay_diagnostics?: SelfPlayDiagnostics;
    objective_metrics?: ObjectiveMetrics;
    match_protocol?: 'paired_sides'; outcomes?: Record<string, number>;
    matchup?: FypMatchupReceipt; team_a_by_side?: Record<string, Record<string, number>>;
    opponent?: { kind: 'seeded_random_legal' | 'frozen_checkpoint'; checkpoint_number?: number | null; run_id?: string };
    exit_code?: number | null; error?: string;
};
export type HistoryRow = FypRunSummary | FypEvaluationSummary;
export type HistoryPage = ReturnType<typeof useFypPage<HistoryRow>>;
type EvaluationControls = {
    episodes: number; seed: number; timeScale: number; canStart: boolean; starting: boolean; blocker: string;
    paired?: boolean;
    matchupSelector?: ReactNode;
    environments: FypEnvironment[]; environmentId: string; onEnvironmentChange: (value: string) => void;
    lesson?: { options: readonly FypPossessionLesson[]; value: FypPossessionLesson; onChange: (value: string) => void };
    operationActive?: boolean; onViewHome?: () => void;
    onEpisodesChange: (value: number) => void; onSeedChange: (value: number) => void;
    onTimeScaleChange: (value: number) => void; onStart: () => void;
};

const labelForRun = (run: FypRunSummary) => run.preset === 'smoke' ? 'Smoke run' : run.preset === 'pilot_50k' ? '50k pilot' : run.preset === 'custom' ? 'Custom-budget run' : run.preset;
const trainingTag = (run: FypRunSummary) => run.training_number ? `T${run.training_number}` : undefined;
const evaluationTag = (evaluation: FypEvaluationSummary) => evaluation.evaluation_number ? `E${evaluation.evaluation_number}` : undefined;
const checkpointLabel = (run?: FypRunSummary) => run?.checkpoint_number ? `C${run.checkpoint_number}` : undefined;
const dateTime = (value?: string) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString() : 'Not recorded';
const duration = (start?: string, end?: string) => {
    if (!start) return 'Not recorded';
    const seconds = Math.max(0, Math.round(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000));
    return Number.isFinite(seconds) ? seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s` : 'Not recorded';
};
const iso = (value?: string) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined;
const format = (value: unknown) => value == null ? '—' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
const reward = (value?: number | null) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '—';
const episodeDuration = (value?: number) => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)}s` : '—';
const winDrawLoss = (outcomes?: Record<string, number>) => outcomes &&
    ['Win', 'Draw', 'Loss'].map(result => outcomes[result] ?? 0).join(' / ');
const environmentReference = (environment?: FypEnvironment) => environment
    ? `${environment.name} · v${environment.version}`
    : 'Not recorded';

type EvidenceProps = {
    policyId: string;
    policy?: FypPolicy;
    mode: 'activity' | 'run' | 'evaluation' | 'evaluations';
    run?: FypRun;
    evaluation?: FypEvaluation;
    history?: HistoryPage;
    live?: boolean;
    onOpenRun?: (runId: string) => void;
    onOpenEvaluation?: (evaluation: FypEvaluationSummary) => void;
    onOpenEnvironment?: (environmentId: string) => void;
    onOpenCheckpoint?: (runId: string) => void;
    evaluationControls?: EvaluationControls;
    onRefreshHistory?: () => void;
};

export function FypV1Evidence({ policyId, policy, mode, run: selectedRun, evaluation: selectedEvaluation,
    history, live, onOpenRun, onOpenEvaluation, onOpenEnvironment, onOpenCheckpoint, evaluationControls, onRefreshHistory }: EvidenceProps) {
    const evaluationRun = selectedRun;
    const evaluationTrainingRun = evaluationRun ?? (selectedEvaluation && {
        run_id: selectedEvaluation.training_run_id, preset: 'Training run', steps: 0, seed: 0, state: '', source_sha256: '',
    });
    const graph = useFypRead<{ training_metrics: TrainingMetric[]; steps_completed: number }>(
        'football_fyp_run_chart', mode === 'run' && selectedRun ? { policyId, runId: selectedRun.run_id } : null,
        live ? 3000 : undefined,
    );
    const stepsCompleted = Math.max(graph.data?.steps_completed ?? 0,
        selectedRun?.steps_completed ?? (selectedRun?.state === 'completed' ? selectedRun.steps : 0));
    if (mode === 'run' && selectedRun) return <section className="fyp-evidence-page fyp-record-detail" aria-label="Training run details">
            <div className="fyp-record-status"><span className={`fyp-state fyp-state-${selectedRun.state.toLowerCase()}`}>{selectedRun.state}</span></div>
            {selectedRun.environment && <div className="fyp-record-environment fyp-environment-cards">
                <FypEnvironmentCard environment={selectedRun.environment} onOpen={onOpenEnvironment} />
            </div>}
            {checkpointLabel(selectedRun) && onOpenCheckpoint && <button className="fg-link fyp-record-checkpoint-link" type="button"
                onClick={() => onOpenCheckpoint(selectedRun.run_id)}>View policy checkpoint {checkpointLabel(selectedRun)} →</button>}
            <div className="fyp-record-grid">
                <Record label="Started" value={dateTime(selectedRun.started_at)} exact={iso(selectedRun.started_at)} />
                <Record label="Finished" value={dateTime(selectedRun.finished_at)} exact={iso(selectedRun.finished_at)} />
                <Record label={selectedRun.finished_at ? 'Duration' : 'Elapsed'} value={duration(selectedRun.started_at, selectedRun.finished_at)} />
                <Record label="Training steps" value={selectedRun.steps.toLocaleString()} />
                <Record label="Steps completed" value={`${stepsCompleted.toLocaleString()} / ${selectedRun.steps.toLocaleString()}`} />
                <Record label="Episodes completed" value={selectedRun.episodes_completed} />
                <ObjectiveSuccess metrics={selectedRun.objective_metrics} />
                <Record label="Goals scored" value={selectedRun.goals_scored} />
                <Record label="Mean episode reward" value={selectedRun.mean_reward?.toFixed(4)} />
                <Record label="Mean episode duration" value={selectedRun.mean_episode_seconds == null ? undefined : `${selectedRun.mean_episode_seconds.toFixed(1)}s`} />
                <Record label="Training name" value={selectedRun.training_number ? `T${selectedRun.training_number}` : undefined} />
                {selectedRun.parent_run_id && <>
                    <Record label="Checkpoint continuation" value={selectedRun.checkpoint_mode} />
                    <Record label="Parent checkpoint" value={selectedRun.parent_checkpoint_number ? `C${selectedRun.parent_checkpoint_number}` : selectedRun.parent_run_id} />
                    <Record label="Starting step" value={selectedRun.starting_step} />
                    <Record label="Additional steps" value={selectedRun.additional_steps} />
                </>}
                <Record label="Training seed" value={selectedRun.seed} />
                {selectedRun.possession_lesson && <Record label="Possession lesson" value={selectedRun.possession_lesson} />}
                <Record label="Simulation speed" value={`${selectedRun.time_scale ?? 1}×`} />
                <Record label="Policy ID" value={selectedRun.policy_id} />
                <Record label="Policy revision" value={selectedRun.policy_revision} />
                <Record label="Policy record SHA-256" value={selectedRun.policy_record_sha256} />
                <Record label="Checkpoint exported" value={selectedRun.exported_model} />
                <Record label="Checkpoint ID" value={checkpointLabel(selectedRun)} />
                <Record label="Exit code" value={selectedRun.exit_code} />
                <Record label="Source SHA-256" value={selectedRun.source_sha256} />
                <Record label="Model SHA-256" value={selectedRun.model_sha256} />
                <Record label="Checkpoint SHA-256" value={selectedRun.checkpoint_sha256} />
                <Record label="Run ID" value={selectedRun.run_id} />
            </div>
            <div className="fyp-step-progress">
                <div className="fyp-step-progress-label"><strong>Training progress</strong><span>{stepsCompleted.toLocaleString()} / {selectedRun.steps.toLocaleString()} steps</span></div>
                <progress max={selectedRun.steps} value={Math.min(selectedRun.steps, stepsCompleted)} />
            </div>
            <section className="fyp-run-metrics" aria-label="Training reward metrics">
                <h3>Reward during training</h3>
                <p className="fg-muted">MA-POCA mean episode reward and mean group reward from trainer summaries, plotted against trainer steps.</p>
                <FypReadMessage label="Trainer reward summaries" read={graph} />
                {graph.data?.training_metrics.length ? <RewardChart points={graph.data.training_metrics} />
                    : graph.data && <p className="fg-muted">No trainer reward summaries have been recorded for this run.</p>}
                <div className="fyp-chart-legend"><span>Mean reward</span><span>Mean group reward</span></div>
            </section>
            <FypBehaviourDiagnostics key={selectedRun.run_id} kind="training" id={selectedRun.run_id}
                policyId={policyId} diagnostics={selectedRun.diagnostics} />
            <EpisodeBreakdowns policyId={policyId} runId={selectedRun.run_id} live={live} />
            {selectedRun.policy_snapshot && <details className="fyp-policy-raw"><summary>Plan snapshot used by this run</summary>
                <pre>{JSON.stringify(selectedRun.policy_snapshot, null, 2)}</pre></details>}
            {selectedRun.error && <p className="fg-error">{selectedRun.error}</p>}
    </section>;
    if (mode === 'evaluation' && selectedEvaluation) return <section className="fyp-evidence-page fyp-record-detail" aria-label="Evaluation details">
            <div className="fyp-record-status"><span className={`fyp-state fyp-state-${selectedEvaluation.state.toLowerCase()}`}>{selectedEvaluation.state}</span></div>
            {selectedEvaluation.evaluation_environment && <div className="fyp-record-environment fyp-environment-cards">
                <FypEnvironmentCard environment={selectedEvaluation.evaluation_environment} onOpen={onOpenEnvironment} />
            </div>}
            {checkpointLabel(evaluationRun) && onOpenCheckpoint && <button className="fg-link fyp-record-checkpoint-link" type="button"
                onClick={() => onOpenCheckpoint(evaluationRun!.run_id)}>View policy checkpoint {checkpointLabel(evaluationRun)} →</button>}
            <div className="fyp-record-grid">
                <Record label="Started" value={dateTime(selectedEvaluation.started_at)} exact={iso(selectedEvaluation.started_at)} />
                <Record label="Finished" value={dateTime(selectedEvaluation.finished_at)} exact={iso(selectedEvaluation.finished_at)} />
                <Record label={selectedEvaluation.finished_at ? 'Duration' : 'Elapsed'} value={duration(selectedEvaluation.started_at, selectedEvaluation.finished_at)} />
                <Record label="Episodes" value={`${selectedEvaluation.episodes_completed ?? 0} / ${selectedEvaluation.requested_episodes}`} />
                <ObjectiveSuccess metrics={selectedEvaluation.objective_metrics} />
                {selectedEvaluation.match_protocol === 'paired_sides' ? <>
                    {selectedEvaluation.matchup ? <>
                        {(['team_a', 'team_b'] as const).map((team, index) => {
                            const matchup = selectedEvaluation.matchup!;
                            const lineup = matchup[team];
                            const label = (key: string) => matchupControllerLabel(matchup, key);
                            return <Record key={team} label={index === 0 ? 'Team A' : 'Team B'}
                                value={new Set(lineup).size === 1 ? `${label(lineup[0])} ×3` : lineup.map(label).join(' / ')} />;
                        })}
                        <Record label="Team A as side 0 · W / D / L" value={winDrawLoss(selectedEvaluation.team_a_by_side?.['0'])} />
                        <Record label="Team A as side 1 · W / D / L" value={winDrawLoss(selectedEvaluation.team_a_by_side?.['1'])} />
                    </> : <Record label="Opponent" value={selectedEvaluation.opponent?.kind === 'frozen_checkpoint'
                        ? selectedEvaluation.opponent.checkpoint_number ? `C${selectedEvaluation.opponent.checkpoint_number}` : selectedEvaluation.opponent.run_id
                        : 'Seeded random legal actions'} />}
                    <Record label={selectedEvaluation.matchup ? 'Team A · Win / Draw / Loss' : 'Win / Draw / Loss'}
                        value={winDrawLoss(selectedEvaluation.outcomes)} />
                </> : <>
                    <Record label="Goals scored" value={selectedEvaluation.goals_scored} />
                    <Record label="Goal rate" value={selectedEvaluation.goal_rate == null ? undefined : `${(selectedEvaluation.goal_rate * 100).toFixed(1)}%`} />
                </>}
                <Record label="Evaluation seed" value={selectedEvaluation.seed} />
                {selectedEvaluation.possession_lesson && <Record label="Possession lesson" value={selectedEvaluation.possession_lesson} />}
                <Record label="Simulation speed" value={`${selectedEvaluation.time_scale ?? 1}×`} />
                <Record label="Policy ID" value={selectedEvaluation.policy_id} />
                <Record label="Policy revision" value={selectedEvaluation.policy_revision} />
                <Record label="Policy record SHA-256" value={selectedEvaluation.policy_record_sha256} />
                <Record label="Evaluation name" value={selectedEvaluation.evaluation_number ? `E${selectedEvaluation.evaluation_number}` : undefined} />
                <Record label="Checkpoint ID" value={checkpointLabel(evaluationRun)} />
                <Record label="Training run" value={`${trainingTag(evaluationTrainingRun!) ? `${trainingTag(evaluationTrainingRun!)} · ` : ''}${labelForRun(evaluationTrainingRun!)}`} />
                <Record label="Training run ID" value={selectedEvaluation.training_run_id} />
                <Record label="Evaluation ID" value={selectedEvaluation.evaluation_id} />
                <Record label="Exit code" value={selectedEvaluation.exit_code} />
            </div>
            {selectedEvaluation.matchup && <details className="fyp-policy-raw"><summary>Saved lineup and controller details</summary>
                <pre>{JSON.stringify(selectedEvaluation.matchup, null, 2)}</pre></details>}
            {selectedEvaluation.policy_snapshot && <details className="fyp-policy-raw"><summary>Plan snapshot used by this evaluation</summary>
                <pre>{JSON.stringify(selectedEvaluation.policy_snapshot, null, 2)}</pre></details>}
            {selectedEvaluation.error && <p className="fg-error">{selectedEvaluation.error}</p>}
            <FypEvaluationDiagnostics key={selectedEvaluation.evaluation_id} evaluationId={selectedEvaluation.evaluation_id}
                policyId={selectedEvaluation.policy_id ?? policyId} diagnostics={selectedEvaluation.diagnostics}
                possessionDiagnostics={selectedEvaluation.possession_diagnostics} selfPlayDiagnostics={selectedEvaluation.selfplay_diagnostics}
                policyPlan={selectedEvaluation.policy_snapshot?.contract?.observations?.channels?.length
                    ? selectedEvaluation.policy_snapshot : policy}
                matchup={selectedEvaluation.matchup} />
            <EpisodeBreakdowns policyId={policyId} evaluationId={selectedEvaluation.evaluation_id} live={live}
                possessionDiagnostics={selectedEvaluation.possession_diagnostics} />
    </section>;

    if (mode === 'evaluations' && history) {
        return <section className="fyp-checkpoint-evaluations" aria-label="Checkpoint evaluations">
            <div className="fyp-episode-heading">
                <h2 className="fyp-checkpoint-section-title">Evaluations</h2>
                <button className="fg-button" type="button" onClick={() => { history.restart(); onRefreshHistory?.(); }}>Refresh evaluations</button>
            </div>
            {evaluationControls && <div className="fyp-evaluation-launcher">
                <h3>Start a new evaluation</h3>
                {evaluationControls.matchupSelector}
                <div className="fyp-evaluation-settings">
                    <label className="fyp-field">Episodes
                        <input aria-label="FYP evaluation episodes" type="number" min={evaluationControls.paired ? 2 : 1} max={100}
                            step={evaluationControls.paired ? 2 : 1} value={evaluationControls.episodes} onChange={event => evaluationControls.onEpisodesChange(Number(event.target.value))} />
                    </label>
                    <label className="fyp-field">Seed
                        <input aria-label="FYP evaluation seed" type="number" min={0} max={2147483647} step={1} value={evaluationControls.seed} onChange={event => evaluationControls.onSeedChange(Number(event.target.value))} />
                    </label>
                    <label className="fyp-field">Simulation speed
                        <select aria-label="FYP evaluation simulation speed" value={evaluationControls.timeScale}
                            onChange={event => evaluationControls.onTimeScaleChange(Number(event.target.value))}>
                            {[1, 2, 3, 5].map(value => <option key={value} value={value}>{value}×</option>)}
                        </select>
                    </label>
                    <label className="fyp-field">Environment
                        <select aria-label="FYP evaluation environment" value={evaluationControls.environmentId}
                            onChange={event => evaluationControls.onEnvironmentChange(event.target.value)}>
                            <option value="" disabled>Select an environment</option>
                            {evaluationControls.environments.map(environment => <option key={environment.environment_id} value={environment.environment_id}>
                                {environment.name} · v{environment.version}
                            </option>)}
                        </select>
                    </label>
                    {evaluationControls.lesson && <label className="fyp-field">Possession lesson
                        <select aria-label="FYP evaluation possession lesson" value={evaluationControls.lesson.value}
                            onChange={event => evaluationControls.lesson?.onChange(event.target.value)}>
                            {evaluationControls.lesson.options.map(lesson => <option key={lesson} value={lesson}>
                                {lesson[0].toUpperCase() + lesson.slice(1)}
                            </option>)}
                        </select>
                    </label>}
                </div>
                <button className="fg-button primary" type="button" disabled={!evaluationControls.canStart} onClick={evaluationControls.onStart}>
                    {evaluationControls.starting ? 'Starting evaluation…' : 'Start evaluation'}
                </button>
                {!evaluationControls.canStart && <p className="fyp-blocker" role="status">{evaluationControls.blocker}</p>}
                {evaluationControls.operationActive && evaluationControls.onViewHome &&
                    <button className="fg-link" type="button" onClick={evaluationControls.onViewHome}>View the active operation on Home →</button>}
            </div>}
            <HistoryRows history={history} onOpenEvaluation={onOpenEvaluation}
                empty="No evaluations recorded for this checkpoint yet." label="Evaluations" />
        </section>;
    }
    if (mode !== 'activity' || !history) return null;
    return <section className="fyp-evidence-page" aria-label="Recent training and evaluation runs">
        <HistoryRows history={history} onOpenRun={onOpenRun} onOpenEvaluation={onOpenEvaluation}
            empty="No training runs or evaluations recorded yet." label="Recent runs" />
    </section>;
}

function HistoryRows({ history, empty, label, onOpenRun, onOpenEvaluation }: {
    history: HistoryPage; empty: string; label: string;
    onOpenRun?: EvidenceProps['onOpenRun']; onOpenEvaluation?: EvidenceProps['onOpenEvaluation'];
}) {
    return <>
        <FypReadMessage label={label} read={history} />
        {history.data && !history.items.length && <p className="fg-muted">{empty}</p>}
        <div className="fyp-evidence-runs" aria-busy={history.loading}>
            {history.items.map(item => 'run_id' in item
                ? <TrainingEvidenceCard key={item.run_id} run={item} onOpen={() => onOpenRun?.(item.run_id)} />
                : <EvaluationEvidenceCard key={item.evaluation_id} evaluation={item} onOpen={() => onOpenEvaluation?.(item)} />)}
        </div>
        <FypPagination label={`${label} pagination`} page={history} />
    </>;
}

function ObjectiveSuccess({ metrics }: { metrics?: ObjectiveMetrics }) {
    return (['NONE', 'MOVE_TO'] as const).map(objective => {
        const counts = metrics?.[objective];
        return counts ? <Record key={objective} label={`${objective} success`}
            value={`${(counts.success_rate * 100).toFixed(1)}% (${counts.successes}/${counts.episodes})`} /> : null;
    });
}

function EpisodeBreakdowns({ policyId, runId, evaluationId, live, possessionDiagnostics }: {
    policyId: string; runId?: string; evaluationId?: string; live?: boolean; possessionDiagnostics?: PossessionDiagnostics;
}) {
    const page = useFypPage<Episode>('football_fyp_episode_page', { policyId, runId, evaluationId, limit: 25 },
        true, live ? 3000 : undefined);
    const label = evaluationId ? 'Recorded episodes' : 'Episode reward breakdowns';
    return <section aria-label={label}>
        <div className="fyp-episode-heading">
            <h3>{label}</h3>
            {!page.followingLatest && <button className="fg-button" type="button" onClick={page.restart}>Refresh episodes</button>}
        </div>
        <FypReadMessage label={label} read={page} />
        {page.data && !page.items.length && <p className="fg-muted">No episode outcomes have been recorded yet.</p>}
        <div className="fyp-episode-breakdown-list" aria-busy={page.loading}>
            {page.items.map((episode, index) => {
                const traceEpisode = possessionDiagnostics?.episodes?.find(item => item.episode === (episode.episode ?? episode.sequence));
                return <details className="fyp-episode-breakdown" key={episode.sequence ?? episode.episode ?? episode.index ?? index}>
                <summary><strong>Episode {episode.episode ?? episode.index ?? page.index * 25 + index + 1}</strong>
                    <span>{episode.objective_type ? `${episode.objective_type} · ${format(episode.outcome)}` : format(episode.outcome)}</span><span>{episodeDuration(episode.elapsed_seconds)}</span>
                    <span>Total {episode.reward_total == null ? '—' : episode.reward_total.toFixed(4)}</span></summary>
                <div className="fyp-episode-reward-parts">
                    <Record label="Time cost reward" value={episode.time_cost_reward?.toFixed(4)} />
                    <Record label="Objective progress reward" value={episode.approach_progress_reward?.toFixed(4)} />
                    <Record label="Acquisition reward" value={episode.acquisition_reward?.toFixed(4)} />
                    <Record label="Ball-to-goal progress reward" value={episode.goal_progress_reward?.toFixed(4)} />
                    <Record label={episode.terminal_reward_type === 'goal' ? 'Goal reward' : 'Terminal reward'} value={episode.terminal_reward?.toFixed(4)} />
                    <Record label="Total reward" value={episode.reward_total?.toFixed(4)} />
                    <Record label="Goals" value={episode.goals} />
                    <Record label="Episode seed" value={episode.seed} />
                    <Record label="Starting ball distance" value={episode.initial_ball_distance_m?.toFixed(2)} />
                    <Record label="Starting ball speed" value={episode.initial_ball_speed_mps == null ? undefined : `${episode.initial_ball_speed_mps.toFixed(2)} m/s`} />
                    <Record label="Possession at start" value={episode.possession_start} />
                    <Record label="First acquisition" value={episode.first_acquisition_seconds == null ? undefined : episode.first_acquisition_seconds < 0
                        ? 'Not acquired' : episodeDuration(episode.first_acquisition_seconds)} />
                    <Record label="Reacquisitions" value={episode.reacquisitions} />
                    <Record label="Possession duration" value={traceEpisode?.possession_seconds == null ? undefined : episodeDuration(traceEpisode.possession_seconds)} />
                    <Record label="Kicks released / attempted" value={episode.applied_kicks == null && episode.kick_attempts == null
                        ? undefined : `${episode.applied_kicks ?? 0} / ${episode.kick_attempts ?? 0}`} />
                    <Record label="Sprint duration" value={episodeDuration(episode.sprint_seconds)} />
                    <Record label="Recorded possession events" value={traceEpisode?.event_count} />
                    <Record label="Starting target distance" value={episode.initial_target_distance_m?.toFixed(2)} />
                    <Record label="Angle between ball and target" value={episode.initial_ball_target_angle_deg == null ? undefined : `${episode.initial_ball_target_angle_deg.toFixed(1)}°`} />
                </div>
            </details>;
            })}
        </div>
        <FypPagination label={`${label} pagination`} page={page} />
    </section>;
}

function Record({ label, value, exact }: { label: string; value: unknown; exact?: string }) {
    return <div className="fyp-record-field"><small>{label}</small><strong title={exact}>{format(value)}</strong>{exact && <code>{exact}</code>}</div>;
}

function RewardChart({ points }: { points: TrainingMetric[] }) {
    const width = 760, height = 190, left = 48, right = 12, top = 12, bottom = 28;
    const values = points.flatMap(point => [point.mean_reward, point.mean_group_reward]).filter(Number.isFinite);
    let min = Math.min(...values), max = Math.max(...values);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    if (max - min < 0.001) { min -= 0.05; max += 0.05; }
    else { const pad = (max - min) * .12; min -= pad; max += pad; }
    const x = (index: number) => left + index * (width - left - right) / Math.max(points.length - 1, 1);
    const y = (value: number) => top + (max - value) * (height - top - bottom) / (max - min);
    const polyline = (key: 'mean_reward' | 'mean_group_reward') => points
        .map((point, index) => `${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(' ');
    const first = points[0], last = points[points.length - 1];
    return <svg className="fyp-reward-chart" viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`Training reward by steps from ${first.step.toLocaleString()} to ${last.step.toLocaleString()}`}>
        <title>Mean training reward by trainer step</title>
        {[0, .5, 1].map(t => {
            const yy = top + t * (height - top - bottom);
            const value = max - t * (max - min);
            return <g key={t}><line className="fyp-reward-chart-grid" x1={left} x2={width - right} y1={yy} y2={yy} />
                <text x={left - 7} y={yy + 4} textAnchor="end">{value.toFixed(2)}</text></g>;
        })}
        <polyline className="fyp-reward-chart-line" points={polyline('mean_reward')} />
        <polyline className="fyp-reward-chart-line group" points={polyline('mean_group_reward')} />
        <text x={left} y={height - 6}>{first.step.toLocaleString()} steps</text>
        <text x={width - right} y={height - 6} textAnchor="end">{last.step.toLocaleString()} steps</text>
    </svg>;
}

function IndexPill({ children, kind }: { children?: string; kind: 'training' | 'evaluation' }) {
    return <span className={`fyp-index-pill fyp-${kind}-pill`}>{children}</span>;
}

export function TrainingEvidenceCard({ run, onOpen }: { run: FypRunSummary & { environment?: FypEnvironment }; onOpen: () => void }) {
    const episodeSummary = `${run.episodes_completed ?? 0} episodes · mean reward ${reward(run.mean_reward)}`;
    return <button className="fyp-evidence-card" type="button" onClick={onOpen}>
        <span><strong>{trainingTag(run) && <IndexPill kind="training">{trainingTag(run)}</IndexPill>}{labelForRun(run)}</strong>
            <small>{dateTime(run.started_at ?? run.finished_at)}</small>
            <small>{run.environment_reference ?? environmentReference(run.environment)}</small></span>
        <span className={`fyp-state fyp-state-${run.state.toLowerCase()}`}>{run.state}</span>
        <span>{run.state === 'completed' ? run.steps.toLocaleString() : `${(run.steps_completed ?? 0).toLocaleString()} / ${run.steps.toLocaleString()}`} steps · {episodeSummary} · seed {run.seed}</span>
    </button>;
}

function EvaluationEvidenceCard({ evaluation, onOpen }: { evaluation: FypEvaluationSummary; onOpen: () => void }) {
    return <button className="fyp-evidence-card" type="button" onClick={onOpen}>
        <span><strong>{evaluationTag(evaluation) && <IndexPill kind="evaluation">{evaluationTag(evaluation)}</IndexPill>}Evaluation</strong>
            <small>{dateTime(evaluation.started_at ?? evaluation.finished_at)}</small>
            <small>{evaluation.environment_reference ?? 'Not recorded'}</small></span>
        <span className={`fyp-state fyp-state-${evaluation.state.toLowerCase()}`}>{evaluation.state}</span>
        <span>{evaluation.episodes_completed ?? 0}/{evaluation.requested_episodes} episodes · {evaluation.goals_scored ?? '—'} goals · seed {evaluation.seed ?? '—'}</span>
    </button>;
}

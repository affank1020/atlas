import { useEffect, useMemo, useState } from 'react';
import { callTool } from './api';
import { diagnosticColors, Series } from './FypDiagnosticChart';
import type { FypMatchupReceipt } from '@atlas/protocol/fyp-matchup';
import type { FypPolicy } from './FypPolicyPage';
import { matchupControllerLabel } from './FypMatchupSelector';
import './FypPossessionDiagnostics.css';
import './FypSelfPlayDiagnostics.css';

export type SelfPlayEpisodeSummary = {
    episode: number; seed: number; outcome: string; elapsed_seconds: number; candidate_team: number;
    starting_team: number; kicks?: number; acquisitions?: number; sample_count?: number;
    recorded_interactions?: number;
    policy_metrics: Record<'candidate' | 'opponent', {
        mean_move_request: number; near_zero_move_fraction: number; mean_forward_request: number;
        mean_turn_magnitude: number; mean_observed_speed_mps: number; sprint_fraction: number;
        kick_requests: number; tackle_requests: number; agent_decisions: number;
    }>;
};
export type SelfPlayDiagnostics = {
    schema_version: 3; state: string; reason?: string; sha256?: string;
    episodes_recorded?: number; episodes_requested?: number; evaluation_state?: string;
    episodes?: SelfPlayEpisodeSummary[]; sampling?: string; limitations?: string;
};
type TraceSample = {
    kind: 'sample'; episode: number; elapsed_seconds: number; decision: number; team_id: number; slot: number;
    agent_id: number; controller: 'candidate' | 'opponent'; observation?: number[]; position?: {
        x: number; z: number; fx: number; fz: number; ballX: number; ballZ: number;
    }; speed_mps?: number; continuous: number[]; discrete: number[];
    legal_actions: boolean[][]; sample_reason: string; controller_id?: string;
};
type Trace = {
    start: { candidate_team: number; seed: number };
    end: { outcome: string; elapsed_seconds: number; terminal_reward_type: string; starting_team: number;
        candidate_team: number; match: { kicks: number; acquisitions: number } };
    samples: TraceSample[]; selected_sample: TraceSample; sample_index: number;
    interactions: TraceSample[]; interaction_offset: number; interaction_page_size: number;
    counts: { samples: number; interactions: number };
};
type Detail = { selfplay_trace: Trace; episode: SelfPlayEpisodeSummary;
    diagnostics: { sampling: string; limitations: string } };
type ObservationChannel = FypPolicy['contract']['observations']['channels'][number];

const fmt = (value: number | undefined, digits = 2) => value != null && Number.isFinite(value) ? value.toFixed(digits) : '—';
const seconds = (value: number) => `${fmt(value)}s`;
const humanize = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const keyFor = (sample: TraceSample) => `${sample.team_id}:${sample.slot}`;
const speed = (sample: TraceSample) => sample.speed_mps ??
    (sample.observation ? Math.hypot(sample.observation[0] * 8, sample.observation[1] * 8) : 0);
function coordinate(sample: TraceSample, candidateTeam: number) {
    if (sample.position) return sample.position;
    const obs = sample.observation;
    if (!obs) return { x: 0, z: 0, fx: 0, fz: 0, ballX: 0, ballZ: 0 };
    const sign = sample.team_id === candidateTeam ? 1 : -1;
    const forwardX = obs[22], forwardZ = obs[23];
    const length = Math.hypot(forwardX, forwardZ) || 1;
    const fx = forwardX / length, fz = forwardZ / length;
    const x = obs[20] * 9, z = obs[21] * 13;
    const ballX = x + obs[8] * 32 * fz + obs[10] * 32 * fx;
    const ballZ = z - obs[8] * 32 * fx + obs[10] * 32 * fz;
    return { x: x * sign, z: z * sign, fx: fx * sign, fz: fz * sign,
        ballX: ballX * sign, ballZ: ballZ * sign };
}
function Pitch({ samples, candidateTeam, cursor, selected }: {
    samples: TraceSample[]; candidateTeam: number; cursor: number; selected: string;
}) {
    const agents = useMemo(() => [...new Set(samples.map(keyFor))], [samples]);
    const atCursor = (items: TraceSample[]) => {
        for (let i = items.length - 1; i >= 0; i--) if (items[i].elapsed_seconds <= cursor) return items[i];
        return items[0];
    };
    const px = (x: number) => 12 + (x + 9) * 276 / 18;
    const py = (z: number) => 12 + (13 - z) * 396 / 26;
    const agentRows = agents.map(key => {
        const rows = samples.filter(sample => keyFor(sample) === key);
        return { key, rows, current: atCursor(rows), points: rows.map(sample => coordinate(sample, candidateTeam)) };
    });
    const ballRows = samples.filter(sample => sample.team_id === candidateTeam && sample.slot === 0);
    const ballPoints = ballRows.map(sample => coordinate(sample, candidateTeam));
    const current = agentRows.find(agent => agent.key === selected)?.current;
    const position = current ? coordinate(current, candidateTeam) : undefined;
    return <svg className="fyp-selfplay-pitch" viewBox="0 0 300 420" role="img" aria-label="Sampled player and ball trajectories on the pitch">
        <rect x="12" y="12" width="276" height="396" rx="2" fill="none" stroke="currentColor" opacity=".55" />
        <line x1="12" x2="288" y1="210" y2="210" stroke="currentColor" opacity=".32" />
        <circle cx="150" cy="210" r="38" fill="none" stroke="currentColor" opacity=".3" />
        <rect x={px(-3.7)} y={py(13)} width={276 * 7.4 / 18} height={396 * 5.5 / 26} fill="none" stroke="currentColor" opacity=".32" />
        <rect x={px(-3.7)} y={py(-7.5)} width={276 * 7.4 / 18} height={396 * 5.5 / 26} fill="none" stroke="currentColor" opacity=".32" />
        {agentRows.map(agent => <g key={agent.key}>
            <polyline points={agent.points.map(point => `${px(point.x)},${py(point.z)}`).join(' ')} fill="none"
                stroke={agent.rows[0]?.team_id === candidateTeam ? diagnosticColors[0] : '#ff958b'}
                strokeWidth={agent.key === selected ? 2.4 : 1.2} opacity={agent.key === selected ? .9 : .42} />
            {agent.current && <circle cx={px(coordinate(agent.current, candidateTeam).x)} cy={py(coordinate(agent.current, candidateTeam).z)}
                r={agent.key === selected ? 4.8 : 3.4} fill={agent.rows[0]?.team_id === candidateTeam ? diagnosticColors[0] : '#ff958b'} />}
        </g>)}
        <polyline points={ballPoints.map(point => `${px(point.ballX)},${py(point.ballZ)}`).join(' ')} fill="none"
            stroke={diagnosticColors[3]} strokeWidth="1.4" strokeDasharray="4 3" opacity=".8" />
        {ballRows.length > 0 && (() => {
            const ball = coordinate(atCursor(ballRows), candidateTeam);
            return <circle cx={px(ball.ballX)} cy={py(ball.ballZ)} r="3.8" fill={diagnosticColors[3]} />;
        })()}
        {position && <line x1={px(position.x)} y1={py(position.z)} x2={px(position.x + position.fx)} y2={py(position.z - position.fz)}
            stroke="#fff" strokeWidth="1.4" />}
    </svg>;
}

function SelfPlayEpisode({ evaluationId, policyId, episodeIndex, summary, traceHash, policyPlan, matchup }: {
    evaluationId: string; policyId?: string; episodeIndex: number; summary: SelfPlayEpisodeSummary; traceHash?: string;
    policyPlan?: FypPolicy;
    matchup?: FypMatchupReceipt;
}) {
    const [detail, setDetail] = useState<Detail>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [cursor, setCursor] = useState(0);
    const [selected, setSelected] = useState('');
    const [interactionOffset, setInteractionOffset] = useState(0);
    const [observationRetry, setObservationRetry] = useState(0);
    const [observationError, setObservationError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        void callTool<Detail>('football_fyp_evaluation_diagnostics', {
            evaluationId, policyId, replayEpisode: episodeIndex, offset: 0, episodeOffset: interactionOffset,
        }, controller.signal).then(result => {
            if (!result.selfplay_trace) throw new Error('The recorded self-play trace is unavailable.');
            if (!controller.signal.aborted) {
                setDetail(result);
                const first = result.selfplay_trace.samples[0];
                if (first) setSelected(current => current || keyFor(first));
            }
        }).catch(failure => {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
        });
        return () => controller.abort();
    }, [evaluationId, policyId, episodeIndex, traceHash, interactionOffset, retry]);

    const trace = detail?.selfplay_trace;
    const selectedRows = trace?.samples.filter(sample => keyFor(sample) === selected) ?? [];
    const current = [...selectedRows].reverse().find(sample => sample.elapsed_seconds <= cursor) ?? selectedRows[0];
    const currentSampleIndex = current && trace ? trace.samples.indexOf(current) : -1;
    const currentObservation = current?.observation ??
        (trace?.sample_index === currentSampleIndex ? trace.selected_sample.observation : undefined);
    useEffect(() => {
        if (!trace || currentSampleIndex < 0) return;
        if (currentObservation?.length === 82) {
            setObservationError('');
            return;
        }
        const controller = new AbortController();
        setObservationError('');
        const timer = window.setTimeout(() => {
            void callTool<Detail>('football_fyp_evaluation_diagnostics', {
                evaluationId, policyId, replayEpisode: episodeIndex, offset: currentSampleIndex,
                episodeOffset: trace.interaction_offset,
            }, controller.signal).then(result => {
                const selectedSample = result.selfplay_trace?.selected_sample;
                if (!selectedSample || selectedSample.observation?.length !== 82)
                    throw new Error('The selected policy observation is unavailable.');
                if (!controller.signal.aborted) setDetail(previous => previous ? {
                    ...previous, selfplay_trace: { ...previous.selfplay_trace, selected_sample: selectedSample,
                        sample_index: result.selfplay_trace.sample_index },
                } : previous);
            }).catch(failure => {
                if (!controller.signal.aborted)
                    setObservationError(failure instanceof Error ? failure.message : String(failure));
            });
        }, 150);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [evaluationId, policyId, episodeIndex, traceHash, currentSampleIndex,
        trace?.sample_index, trace?.interaction_offset, currentObservation, observationRetry]);
    const metric = summary.policy_metrics;
    const decisionTimes = selectedRows.map(sample => sample.elapsed_seconds);
    const moveX = selectedRows.map(sample => sample.continuous[0]);
    const moveZ = selectedRows.map(sample => sample.continuous[1]);
    const turn = selectedRows.map(sample => sample.continuous[2]);
    const observedSpeed = selectedRows.map(speed);
    const sprint = selectedRows.map(sample => sample.discrete[0]);
    const interaction = selectedRows.map(sample => sample.discrete[1]);
    const agentOptions = trace ? [...new Map(trace.samples.map(sample => [keyFor(sample), sample])).values()] : [];
    const observationChannels: ObservationChannel[] = policyPlan?.contract?.observations?.channels ?? [];
    const sideLabels = matchup ? { candidate: 'Team A', opponent: 'Team B' } : { candidate: 'Candidate', opponent: 'Opponent' };
    return <div className="fyp-diagnostic-episode fyp-selfplay-episode">
        <h4>Episode {summary.episode} <span>{summary.outcome} · {seconds(summary.elapsed_seconds)} · seed {summary.seed}</span></h4>
        {error && <div role="alert"><p className="fg-error">{error}</p>
            <button type="button" className="fg-button" onClick={() => setRetry(value => value + 1)}>Retry diagnostics</button></div>}
        {!trace || !detail ? !error && <p role="status">Loading verified per-agent trace…</p> : <>
            <div className="fyp-diagnostic-visuals">
                <div className="fyp-diagnostic-panel">
                    <div className="fyp-diagnostic-heading"><h5>Where each side went</h5>
                        <span className="fyp-selfplay-legend"><i className="candidate" /> {sideLabels.candidate} <i className="opponent" /> {sideLabels.opponent} <i className="ball" /> Ball</span></div>
                    <Pitch samples={trace.samples} candidateTeam={trace.start.candidate_team} cursor={cursor} selected={selected} />
                    <label className="fyp-diagnostic-scrubber">Timeline · {seconds(cursor)}
                        <input type="range" min={0} max={summary.elapsed_seconds} step={0.1} value={cursor}
                            onChange={event => setCursor(Number(event.target.value))} />
                    </label>
                    <label className="fyp-possession-player">Agent <select value={selected} onChange={event => setSelected(event.target.value)}>
                        {agentOptions.map(sample => <option key={keyFor(sample)} value={keyFor(sample)}>
                            {sideLabels[sample.controller]} · player {sample.slot + 1} · {matchup && sample.controller_id
                                ? matchupControllerLabel(matchup, sample.controller_id) : `ID ${sample.agent_id}`}</option>)}
                    </select></label>
                    {current && <dl className="fyp-possession-state">
                        <div><dt>Position (m)</dt><dd>{fmt(coordinate(current, trace.start.candidate_team).x)}, {fmt(coordinate(current, trace.start.candidate_team).z)}</dd></div>
                        <div><dt>Observed speed</dt><dd>{fmt(speed(current))} m/s</dd></div>
                        <div><dt>Facing</dt><dd>{fmt(Math.atan2(coordinate(current, trace.start.candidate_team).fx,
                            coordinate(current, trace.start.candidate_team).fz) * 180 / Math.PI, 0)}°</dd></div>
                        <div><dt>Move request X / Z</dt><dd>{fmt(current.continuous[0])}, {fmt(current.continuous[1])}</dd></div>
                        <div><dt>Turn request</dt><dd>{fmt(current.continuous[2])}</dd></div>
                        <div><dt>Sprint request</dt><dd>{current.discrete[0] ? 'On' : 'Off'}</dd></div>
                        <div><dt>Interaction request</dt><dd>{['None', 'Kick', 'Tackle'][current.discrete[1]]}</dd></div>
                        <div><dt>Observation decision</dt><dd>#{current.decision} · {current.sample_reason}</dd></div>
                    </dl>}
                    {current && <details className="fyp-selfplay-observation"><summary>Policy observation · 82 values</summary>
                        <p className="fg-muted">Channel and component names follow the {policyPlan?.display_name ?? 'policy'} observation plan. Scale shows the divisor used for each value.</p>
                        {policyPlan?.contract?.observations?.reference_frame && <p className="fg-muted">{policyPlan.contract.observations.reference_frame}</p>}
                        {!observationChannels.length && <p className="fg-muted">The policy observation plan is unavailable, so only the indexes and values can be shown.</p>}
                        {currentObservation?.length === 82 ?
                            <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table" aria-label="Policy observation values mapped to plan components">
                                <thead><tr><th>Index</th><th>Channel</th><th>Component</th><th>Scale</th><th>Recorded value</th></tr></thead>
                                <tbody>{currentObservation.map((value, index) => {
                                    const channel = observationChannels.find(item => index >= item.start && index < item.start + item.size);
                                    const componentIndex = channel ? index - channel.start : -1;
                                    const component = componentIndex >= 0 ? channel?.components[componentIndex] : undefined;
                                    const divisors = channel?.details?.divisors;
                                    const divisor = Array.isArray(divisors) && typeof divisors[componentIndex] === 'number'
                                        ? divisors[componentIndex] as number : undefined;
                                    const planContext = [channel?.encoding, channel?.frame].filter(Boolean).join(' · ');
                                    return <tr key={index}>
                                        <td>{index}</td>
                                        <td title={planContext}>{channel ? humanize(channel.name) : 'Unmapped'}</td>
                                        <td title={planContext}>{component ? humanize(component) : `Observation ${index}`}</td>
                                        <td>{divisor === undefined ? '—' : `÷${divisor}`}</td>
                                        <td>{fmt(value, 5)}</td>
                                    </tr>;
                                })}</tbody>
                            </table></div> :
                            <div role="status"><p>{observationError || 'Loading selected policy observation…'}</p>
                                {observationError && <button type="button" className="fg-button"
                                    onClick={() => setObservationRetry(value => value + 1)}>Retry observation</button>}
                            </div>}
                    </details>}
                </div>
                <div className="fyp-diagnostic-panel">
                    <h5>Selected agent: commands and movement</h5>
                    <Series times={decisionTimes} series={[{ name: 'Move X', values: moveX }, { name: 'Move forward', values: moveZ }, { name: 'Turn', values: turn }]}
                        domain={[-1, 1]} endTime={summary.elapsed_seconds} cursor={cursor} />
                    <Series times={decisionTimes} series={[{ name: 'Speed m/s', values: observedSpeed }, { name: 'Sprint', values: sprint }, { name: 'Interaction', values: interaction }]}
                        domain={[0, 8]} endTime={summary.elapsed_seconds} cursor={cursor} />
                    <div className="fyp-selfplay-summary-grid">
                        {(['candidate', 'opponent'] as const).map(side => <div key={side}>
                            <strong>{sideLabels[side]}</strong>
                            <span>Move request {fmt(metric[side].mean_move_request)} · observed speed {fmt(metric[side].mean_observed_speed_mps)} m/s</span>
                            <span>Stationary actions {fmt(metric[side].near_zero_move_fraction * 100, 0)}% · sprint {fmt(metric[side].sprint_fraction * 100, 0)}%</span>
                            <span>Kicks {metric[side].kick_requests} · tackles {metric[side].tackle_requests} requests</span>
                        </div>)}
                    </div>
                </div>
            </div>
            <div className="fyp-diagnostic-panel fyp-selfplay-interactions">
                <div className="fyp-diagnostic-heading"><h5>Kick and tackle requests</h5><span>Policy actions; match stats report outcomes</span></div>
                {!trace.interactions.length ? <p className="fg-muted">No sampled kick or tackle requests.</p> : <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
                    <thead><tr><th>Time</th><th>Side</th><th>Player</th><th>Request</th><th>Move</th><th>Speed</th></tr></thead>
                    <tbody>{trace.interactions.map(sample => <tr key={`${sample.team_id}-${sample.slot}-${sample.decision}`}>
                        <td>{seconds(sample.elapsed_seconds)}</td><td>{sideLabels[sample.controller]}</td><td>{sample.slot + 1}</td>
                        <td>{['None', 'Kick', 'Tackle'][sample.discrete[1]]}</td>
                        <td>{fmt(Math.hypot(sample.continuous[0], sample.continuous[1]))}</td><td>{fmt(speed(sample))} m/s</td>
                    </tr>)}</tbody></table></div>}
                {trace.counts.interactions > trace.interaction_page_size && <div className="fyp-possession-controls">
                    <button type="button" className="fg-button" disabled={trace.interaction_offset === 0}
                        onClick={() => setInteractionOffset(Math.max(0, trace.interaction_offset - trace.interaction_page_size))}>Previous requests</button>
                    <span>{trace.interaction_offset + 1}–{Math.min(trace.counts.interactions, trace.interaction_offset + trace.interactions.length)} of {trace.counts.interactions}</span>
                    <button type="button" className="fg-button" disabled={trace.interaction_offset + trace.interaction_page_size >= trace.counts.interactions}
                        onClick={() => setInteractionOffset(trace.interaction_offset + trace.interaction_page_size)}>Next requests</button>
                </div>}
            </div>
            <p className="fg-muted">{trace.counts.samples} saved decisions. {detail.diagnostics.sampling} Coordinates are reconstructed from policy observations, not direct Rigidbody telemetry.</p>
        </>}
    </div>;
}

export function FypSelfPlayDiagnostics({ evaluationId, policyId, diagnostics, policyPlan, matchup }: {
    evaluationId: string; policyId?: string; diagnostics: SelfPlayDiagnostics;
    policyPlan?: FypPolicy;
    matchup?: FypMatchupReceipt;
}) {
    const [episodeIndex, setEpisodeIndex] = useState(0);
    const episodes = diagnostics.episodes ?? [];
    if (diagnostics.state === 'summary_only') return <section className="fyp-diagnostics fyp-possession-diagnostics fyp-selfplay-diagnostics" aria-label="Self-play action summaries">
        <div className="fyp-diagnostic-heading"><h3>Available self-play action summaries</h3><span>{episodes.length} episodes</span></div>
        <p className="fg-muted">{diagnostics.reason}</p>
        <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
            <thead><tr><th>Episode</th><th>Outcome</th><th>Time</th><th>{matchup ? 'Team A move / speed' : 'Candidate move / speed'}</th><th>{matchup ? 'Team B move / speed' : 'Opponent move / speed'}</th><th>{matchup ? 'Kick requests A / B' : 'Kick requests C / O'}</th><th>Acquisitions</th></tr></thead>
            <tbody>{episodes.map(episode => <tr key={episode.episode}>
                <td>Episode {episode.episode}</td><td>{episode.outcome}</td><td>{seconds(episode.elapsed_seconds)}</td>
                <td>{fmt(episode.policy_metrics.candidate.mean_move_request)} / {fmt(episode.policy_metrics.candidate.mean_observed_speed_mps)} m/s</td>
                <td>{fmt(episode.policy_metrics.opponent.mean_move_request)} / {fmt(episode.policy_metrics.opponent.mean_observed_speed_mps)} m/s</td>
                <td>{episode.policy_metrics.candidate.kick_requests} / {episode.policy_metrics.opponent.kick_requests}</td>
                <td>{episode.acquisitions ?? '—'}</td>
            </tr>)}</tbody>
        </table></div>
    </section>;
    if (diagnostics.state !== 'complete') return <section className="fyp-diagnostics" aria-label="Self-play diagnostics">
        <h3>Self-play diagnostics</h3><p className="fg-muted">{diagnostics.state === 'pending' ? 'Per-agent traces will be available when this evaluation finishes.' :
            diagnostics.state === 'incomplete' ? 'Per-agent trace recording is incomplete.' : 'No per-agent self-play trace is available for this evaluation.'}</p>
        {diagnostics.reason && <p className="fg-muted">{diagnostics.reason}</p>}
    </section>;
    const sideMetric = (side: 'candidate' | 'opponent', key: 'mean_move_request' | 'mean_observed_speed_mps' | 'kick_requests' | 'tackle_requests') =>
        episodes.reduce((total, episode) => total + episode.policy_metrics[side][key], 0) / Math.max(episodes.length, 1);
    const selectedIndex = Math.min(episodeIndex, Math.max(0, episodes.length - 1));
    return <section className="fyp-diagnostics fyp-possession-diagnostics fyp-selfplay-diagnostics" aria-label="Self-play diagnostics">
        <div className="fyp-diagnostic-heading"><h3>Per-agent self-play diagnostics</h3><span>{diagnostics.episodes_recorded ?? episodes.length} / {diagnostics.episodes_requested ?? episodes.length} episodes traced</span></div>
        <div className="fyp-possession-summary">
            <div><strong>{fmt(sideMetric('candidate', 'mean_move_request'))} / {fmt(sideMetric('opponent', 'mean_move_request'))}</strong><span>Mean move request · {matchup ? 'Team A / Team B' : 'candidate / opponent'}</span></div>
            <div><strong>{fmt(sideMetric('candidate', 'mean_observed_speed_mps'))} / {fmt(sideMetric('opponent', 'mean_observed_speed_mps'))} m/s</strong><span>Mean observed speed · {matchup ? 'Team A / Team B' : 'candidate / opponent'}</span></div>
            <div><strong>{fmt(sideMetric('candidate', 'kick_requests'), 1)} / {fmt(sideMetric('opponent', 'kick_requests'), 1)}</strong><span>Mean kick requests · {matchup ? 'Team A / Team B' : 'candidate / opponent'}</span></div>
            <div><strong>{episodes.filter(episode => episode.outcome === 'Win').length} / {episodes.filter(episode => episode.outcome === 'Draw').length} / {episodes.filter(episode => episode.outcome === 'Loss').length}</strong><span>{matchup ? 'Team A' : 'Candidate'} wins / draws / losses</span></div>
        </div>
        <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
            <thead><tr><th>Episode</th><th>Outcome</th><th>Time</th><th>{matchup ? 'Kick requests A / B' : 'Kick requests C / O'}</th><th>Acquisitions</th><th>Samples</th></tr></thead>
            <tbody>{episodes.map((episode, index) => <tr key={episode.episode} aria-selected={selectedIndex === index}>
                <td><button type="button" aria-pressed={selectedIndex === index} onClick={() => setEpisodeIndex(index)}>Episode {episode.episode}</button></td>
                <td>{episode.outcome}</td><td>{seconds(episode.elapsed_seconds)}</td>
                <td>{episode.policy_metrics.candidate.kick_requests} / {episode.policy_metrics.opponent.kick_requests}</td>
                <td>{episode.acquisitions ?? '—'}</td><td>{episode.sample_count}</td>
            </tr>)}</tbody>
        </table></div>
        {episodes[selectedIndex] && <SelfPlayEpisode key={selectedIndex} evaluationId={evaluationId} policyId={policyId}
            episodeIndex={selectedIndex} summary={episodes[selectedIndex]} traceHash={diagnostics.sha256} policyPlan={policyPlan} matchup={matchup} />}
        <p className="fg-muted">{diagnostics.sampling} {diagnostics.limitations}</p>
    </section>;
}

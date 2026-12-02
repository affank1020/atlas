import { useEffect, useState } from 'react';
import { callTool } from './api';
import { diagnosticColors, Series } from './FypDiagnosticChart';
import './FypPossessionDiagnostics.css';

export type PossessionEpisodeSummary = {
    episode: number; seed: number; outcome: string; possession_start: 'held' | 'stationary' | 'moving';
    elapsed_seconds: number; first_acquisition_seconds: number; kick_attempts: number; applied_kicks: number;
    sprint_seconds: number; possession_seconds: number; reward_total: number; event_count?: number;
};
type Diagnostics = { state: string; reason?: string; sha256?: string; episodes?: PossessionEpisodeSummary[] };
type Vec = { x: number; y: number; z: number };
type Move = { x: number; y: number };
type Timed = { elapsed_seconds: number };
type RosterPlayer = { agent_id: number; team_id: number; name: string; controller: string };
type Header = {
    seed: number; scene: string; policy_id: string; contract_id: string; roster: RosterPlayer[];
    pitch_centre: Vec; pitch_width: number; pitch_length: number;
    goals: { defending_team_id: number; position: Vec; opening_width: number }[];
};
type PlayerState = {
    agent_id: number; position: Vec; velocity: Vec; yaw_degrees: number; stamina: number; max_stamina: number;
    sprinting: boolean; sprint_exhausted: boolean; reacquisition_seconds: number;
    tackle_cooldown_seconds: number; tackle_recovery_seconds: number;
};
type OwnershipChange = Timed & { owner_id: number };
type State = OwnershipChange & { players: PlayerState[]; ball_position: Vec; ball_velocity: Vec; protection_seconds: number };
type Action = Timed & {
    agent_id: number; decision: number; continuous: number[]; discrete: number[];
    movement: Move; motor_movement: Move; yaw: number; sprint: boolean; kick_degrees: number; kick_power: number;
    interaction_queued: boolean;
};
type TraceEvent = OwnershipChange & {
    sequence: number; event_type: string; result: string; agent_id: number; previous_owner_id: number;
    degrees: number; power: number; position: Vec; velocity: Vec;
};
type ObservationRef = Timed & { agent_id: number; decision: number; terminal: boolean };
type Detail = {
    header: Header;
    diagnostics: { sampling: string; limitations: string };
    model_sha256: string; checkpoint_sha256: string; evaluation_source_sha256: string;
    action_channels: { name: string; kind: 'continuous' | 'discrete'; index: number; range: [number, number]; meaning: string }[];
    observation_channels: { name: string; start: number; size: number; components?: string[]; encoding?: string; frame?: string }[];
    possession_trace: {
        start: { owner_id: number; initial_ball_speed_mps: number; initial_ball_distance_m: number };
        end: { time_cost_reward: number; acquisition_reward: number; goal_progress_reward?: number; terminal_reward: number; reward_total: number };
        states: State[]; actions: Action[]; events: TraceEvent[];
        markers: (TraceEvent & { event_index: number })[]; ownership_changes: OwnershipChange[];
        event_offset: number; event_page_size: number;
        observation_samples: ObservationRef[]; observation: ObservationRef & { values: number[] }; observation_index: number;
        counts: { states: number; actions: number; events: number; observations: number };
    };
};

const fmt = (n: number | undefined, decimals = 2) => n !== undefined && Number.isFinite(n) ? n.toFixed(decimals) : '—';
const title = (value: string) => value.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, char => char.toUpperCase());
const time = (value: number) => value < 0 ? '—' : `${fmt(value)} s`;
const speed = (v: Vec) => Math.hypot(v.x, v.z);
const point = (v: Move) => `${fmt(v.x)}, ${fmt(v.y)}`;
function lastAt<T extends Timed>(items: T[], seconds: number): T | undefined {
    for (let index = items.length - 1; index >= 0; index--)
        if (items[index].elapsed_seconds <= seconds) return items[index];
}
const teamColor = (team: number) => team === 0 ? diagnosticColors[0] : '#ff958b';
const interactionLabel = (value: number) => ['None', 'Kick', 'Tackle'][value];

export function FypPossessionDiagnostics({ evaluationId, policyId, diagnostics }: {
    evaluationId: string; policyId?: string; diagnostics: Diagnostics;
}) {
    const episodes = diagnostics.episodes ?? [];
    const looseStarts = episodes.some(episode => episode.possession_start !== 'held');
    const [episodeIndex, setEpisodeIndex] = useState(() => Math.max(0, episodes.findIndex(episode => episode.outcome === 'Timeout')));
    const [filter, setFilter] = useState('');
    const [sort, setSort] = useState('episode');
    if (diagnostics.state !== 'complete') {
        const message = diagnostics.state === 'pending' ? 'Episode traces will be available when the evaluation finishes.' :
            diagnostics.state === 'incomplete' ? 'Possession recording is incomplete.' :
            diagnostics.state === 'disabled' ? 'Diagnostic recording was disabled for this evaluation.' :
            'This evaluation has no possession trace.';
        return <section className="fyp-diagnostics" aria-label="Evaluation diagnostics">
            <h3>Possession diagnostics</h3><p className="fg-muted">{message}</p>
            {diagnostics.reason && <p className="fg-muted">{diagnostics.reason}</p>}
        </section>;
    }

    const scored = episodes.filter(episode => episode.outcome === 'Goal scored');
    const outcomes = [...new Set(episodes.map(episode => episode.outcome))];
    const loose = episodes.filter(episode => episode.possession_start !== 'held');
    const acquired = loose.filter(episode => episode.first_acquisition_seconds >= 0);
    const mean = (items: PossessionEpisodeSummary[], key: 'elapsed_seconds' | 'first_acquisition_seconds' | 'possession_seconds' | 'sprint_seconds') =>
        items.length ? time(items.reduce((total, episode) => total + episode[key], 0) / items.length) : '—';
    const visible = episodes.map((episode, index) => ({ ...episode, index }))
        .filter(episode => !filter || episode.outcome === filter)
        .sort((a, b) => sort === 'possession' ? b.possession_seconds - a.possession_seconds :
            sort === 'kicks' ? b.kick_attempts - a.kick_attempts :
            sort === 'acquisition' ? (a.first_acquisition_seconds < 0 ? Infinity : a.first_acquisition_seconds) -
                (b.first_acquisition_seconds < 0 ? Infinity : b.first_acquisition_seconds) :
            sort === 'duration' ? a.elapsed_seconds - b.elapsed_seconds : a.index - b.index);
    const selected = episodes[episodeIndex];

    return <section className="fyp-diagnostics fyp-possession-diagnostics" aria-label="Evaluation diagnostics">
        <div className="fyp-diagnostic-heading"><h3>Possession diagnostics</h3><span>{episodes.length} episodes recorded</span></div>
        <div className="fyp-possession-summary">
            <div><strong>{scored.length} / {episodes.length}</strong> <span>Deliberate goals</span><small>Mean time to goal {mean(scored, 'elapsed_seconds')}</small></div>
            {looseStarts && <div><strong>{acquired.length} / {loose.length}</strong> <span>Acquired from loose</span>
                <small>Mean time to acquire {mean(acquired, 'first_acquisition_seconds')}</small></div>}
            <div><strong>{mean(episodes, 'possession_seconds')}</strong> <span>Mean time in possession</span>
                <small>Mean sprint time {mean(episodes, 'sprint_seconds')}</small></div>
            <div><strong>{episodes.reduce((total, episode) => total + episode.applied_kicks, 0)} / {episodes.reduce((total, episode) => total + episode.kick_attempts, 0)}</strong>
                <span>Kicks released / attempted</span><small>{outcomes.map(outcome => `${outcome} ${episodes.filter(episode => episode.outcome === outcome).length}`).join(' · ')}</small></div>
        </div>
        <div className="fyp-diagnostic-heading">
            <h4>Explore episodes</h4>
            <div className="fyp-possession-controls">
                <label>Outcome <select value={filter} onChange={event => {
                    const outcome = event.target.value;
                    setFilter(outcome);
                    if (outcome && selected?.outcome !== outcome) setEpisodeIndex(episodes.findIndex(episode => episode.outcome === outcome));
                }}><option value="">All outcomes</option>{outcomes.map(outcome => <option key={outcome}>{outcome}</option>)}</select></label>
                <label>Sort <select value={sort} onChange={event => setSort(event.target.value)}>
                    <option value="episode">Episode order</option><option value="duration">Shortest duration</option>
                    <option value="possession">Most possession</option><option value="kicks">Most kick attempts</option>
                    {looseStarts && <option value="acquisition">Fastest acquisition</option>}
                </select></label>
            </div>
        </div>
        <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
            <thead><tr><th>Episode</th><th>Outcome</th><th>Time</th>{looseStarts && <><th>Start</th><th>First acquisition</th></>}
                <th>Possession</th><th>Kicks</th><th>Sprint</th></tr></thead>
            <tbody>{visible.map(episode => <tr key={episode.index} aria-selected={episodeIndex === episode.index}>
                <td><button type="button" aria-pressed={episodeIndex === episode.index} onClick={() => setEpisodeIndex(episode.index)}>Episode {episode.episode}</button></td>
                <td>{episode.outcome}</td><td>{time(episode.elapsed_seconds)}</td>
                {looseStarts && <><td>{title(episode.possession_start)}</td><td>{time(episode.first_acquisition_seconds)}</td></>}
                <td>{time(episode.possession_seconds)}</td><td>{episode.applied_kicks} / {episode.kick_attempts}</td><td>{time(episode.sprint_seconds)}</td>
            </tr>)}</tbody>
        </table></div>
        {selected && <PossessionEpisode key={episodeIndex} evaluationId={evaluationId} policyId={policyId}
            episodeIndex={episodeIndex} episode={selected} traceHash={diagnostics.sha256} />}
    </section>;
}

function PossessionEpisode({ evaluationId, policyId, episodeIndex, episode, traceHash }: {
    evaluationId: string; policyId?: string; episodeIndex: number; episode: PossessionEpisodeSummary; traceHash?: string;
}) {
    const [detail, setDetail] = useState<Detail>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [cursor, setCursor] = useState(0);
    const [agentId, setAgentId] = useState(0);
    const [observationIndex, setObservationIndex] = useState(0);
    const [eventOffset, setEventOffset] = useState(0);
    const [selectedEvent, setSelectedEvent] = useState<TraceEvent>();
    const [actionGroup, setActionGroup] = useState('movement');
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        void callTool<Detail>('football_fyp_evaluation_diagnostics', {
            evaluationId, policyId, replayEpisode: episodeIndex, offset: observationIndex,
            ...(eventOffset ? { episodeOffset: eventOffset } : {}),
        }, controller.signal).then(result => {
            if (!result.possession_trace || !result.header) throw new Error('The recorded possession trace is unavailable.');
            if (!controller.signal.aborted) setDetail(result);
        }).catch(failure => {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
        });
        return () => controller.abort();
    }, [evaluationId, policyId, episodeIndex, traceHash, observationIndex, eventOffset, retry]);

    const trace = detail?.possession_trace;
    const header = detail?.header;
    const agent = header?.roster.find(player => player.agent_id === agentId) ?? header?.roster[0];
    const playerName = (id: number) => id ? header?.roster.find(player => player.agent_id === id)?.name ?? `Player ${id}` : 'Loose ball';
    const state = trace ? lastAt(trace.states, cursor) ?? trace.states[0] : undefined;
    const player = state?.players.find(player => player.agent_id === agent?.agent_id);
    const owner = trace ? lastAt(trace.ownership_changes, cursor)?.owner_id ?? trace.start.owner_id : 0;
    const actions = trace?.actions.filter(action => action.agent_id === agent?.agent_id) ?? [];
    const action = lastAt(actions, cursor);
    const observations = trace?.observation_samples.flatMap((observation, index) =>
        observation.agent_id === agent?.agent_id ? [{ ...observation, index }] : []) ?? [];
    const duration = episode.elapsed_seconds;
    const jump = (seconds: number, event?: TraceEvent) => { setCursor(seconds); setSelectedEvent(event); };
    const selectObservation = (index: number, seconds: number) => { setObservationIndex(index); jump(seconds); };

    return <div className="fyp-diagnostic-episode">
        <h4>Episode {episode.episode} <span>{episode.outcome} · {time(duration)} · {title(episode.possession_start)} start</span></h4>
        {error && <div role="alert"><p className="fg-error">{error}</p>
            <button type="button" className="fg-button" onClick={() => setRetry(value => value + 1)}>Retry diagnostics</button></div>}
        {!trace || !detail || !header || !state ? !error && <p role="status">Loading verified episode trace…</p> : <>
            <div className="fyp-diagnostic-visuals">
                <div className="fyp-diagnostic-panel">
                    <div className="fyp-diagnostic-heading"><h5>Player and ball paths</h5><strong>{owner ? `${playerName(owner)} in possession` : 'Loose ball'}</strong></div>
                    <Pitch header={header} states={trace.states} state={state} selectedPlayer={agent?.agent_id} owner={owner} event={selectedEvent} />
                    <div className="fyp-diagnostic-legend"><span style={{ color: diagnosticColors[0] }}>● Player / facing</span>
                        <span style={{ color: diagnosticColors[1] }}>● Ball</span><span>○ Possession</span></div>
                    <label className="fyp-diagnostic-scrubber">Episode timeline · {time(cursor)}
                        <input type="range" min={0} max={duration} step={0.01} value={cursor} onChange={event => jump(Number(event.target.value))} />
                    </label>
                    <OwnershipTimeline changes={trace.ownership_changes} initialOwner={trace.start.owner_id} cursor={cursor}
                        duration={duration} header={header} name={playerName} jump={jump} />
                    {!!trace.markers.length && <div className="fyp-possession-markers" aria-label="Possession and goal markers">
                        {trace.markers.map(event =>
                            <button key={event.sequence} type="button" className={`fyp-possession-marker ${event.event_type}`}
                                style={{ left: `${100 * event.elapsed_seconds / duration}%` }}
                                aria-pressed={selectedEvent?.sequence === event.sequence} title={`${time(event.elapsed_seconds)} · ${title(event.event_type)} · ${title(event.result)}`}
                                aria-label={`Jump to ${title(event.event_type)} at ${time(event.elapsed_seconds)}`}
                                onClick={() => {
                                    setEventOffset(Math.floor(event.event_index / trace.event_page_size) * trace.event_page_size);
                                    jump(event.elapsed_seconds, event);
                                }} />)}
                    </div>}
                    {header.roster.length > 1 && <label className="fyp-possession-player">Player <select value={agent?.agent_id}
                        onChange={event => {
                            const id = Number(event.target.value);
                            setAgentId(id);
                            const index = trace.observation_samples.findIndex(sample => sample.agent_id === id);
                            if (index >= 0) setObservationIndex(index);
                        }}>
                        {header.roster.map(player => <option key={player.agent_id} value={player.agent_id}>{player.name}</option>)}
                    </select></label>}
                    {player && <dl className="fyp-possession-state">
                        <div><dt>Speed</dt><dd>{fmt(speed(player.velocity))} m/s</dd></div>
                        <div><dt>Facing</dt><dd>{fmt(player.yaw_degrees, 0)}°</dd></div>
                        <div><dt>Stamina</dt><dd>{fmt(100 * player.stamina / player.max_stamina, 0)}%</dd></div>
                        <div><dt>Sprint</dt><dd>{player.sprinting ? 'Active' : player.sprint_exhausted ? 'Exhausted' : 'Off'}</dd></div>
                        <div><dt>Reacquisition cooldown</dt><dd>{time(player.reacquisition_seconds)}</dd></div>
                        <div><dt>Possession protection</dt><dd>{time(state.protection_seconds)}</dd></div>
                        <div><dt>World X / Z</dt><dd>{fmt(player.position.x)} / {fmt(player.position.z)} m</dd></div>
                        <div><dt>World velocity X / Z</dt><dd>{fmt(player.velocity.x)} / {fmt(player.velocity.z)} m/s</dd></div>
                        <div><dt>Tackle cooldown</dt><dd>{time(player.tackle_cooldown_seconds)}</dd></div>
                        <div><dt>Tackle recovery</dt><dd>{time(player.tackle_recovery_seconds)}</dd></div>
                        <div><dt>Ball speed</dt><dd>{fmt(speed(state.ball_velocity))} m/s</dd></div>
                    </dl>}
                </div>
                <div className="fyp-diagnostic-panel">
                    <h5>Movement and stamina</h5>
                    <PhysicalCharts states={trace.states} playerId={agent?.agent_id} cursor={cursor} duration={duration} />
                    <div className="fyp-diagnostic-heading"><h5>Policy decisions</h5>
                        <select aria-label="Action channels" value={actionGroup} onChange={event => setActionGroup(event.target.value)}>
                            <option value="movement">Movement and rotation</option><option value="kick">Kick aim and power</option>
                            <option value="discrete">Sprint and interaction</option>
                        </select></div>
                    <ActionCharts actions={actions} channels={detail.action_channels} group={actionGroup} duration={duration} cursor={cursor} />
                    {action && <dl className="fyp-possession-state">
                        <div><dt>Decision</dt><dd>#{action.decision} · {time(action.elapsed_seconds)}</dd></div>
                        <div><dt>Movement request X / Z</dt><dd>{point(action.movement)}</dd></div>
                        <div><dt>Motor movement X / Z</dt><dd>{point(action.motor_movement)}</dd></div>
                        <div><dt>Turn input</dt><dd>{fmt(action.yaw)}</dd></div>
                        <div><dt>Sprint request</dt><dd>{action.sprint ? 'On' : 'Off'}</dd></div>
                        <div><dt>Interaction</dt><dd>{interactionLabel(action.discrete[1])}{action.discrete[1] !== 0 &&
                            (action.interaction_queued ? ' · queued' : ' · rejected')}</dd></div>
                        {action.discrete[1] === 1 && <div><dt>Kick request</dt><dd>{fmt(action.kick_degrees, 1)}° at {fmt(action.kick_power * 100, 0)}%</dd></div>}
                    </dl>}
                </div>
            </div>
            <div className="fyp-diagnostic-heading"><h5>Possession and match events</h5>
                <span>{trace.counts.events} events</span></div>
            <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
                <thead><tr><th>Time</th><th>Event</th><th>Player</th><th>Result</th><th>Details</th></tr></thead>
                <tbody>
                    {trace.event_offset === 0 && <tr><td><button type="button" onClick={() => jump(0)}>0.00 s</button></td><td>Reset</td>
                        <td>{trace.start.owner_id ? playerName(trace.start.owner_id) : '—'}</td><td>{title(episode.possession_start)} start</td>
                        <td>Ball speed {fmt(trace.start.initial_ball_speed_mps)} m/s · distance {fmt(trace.start.initial_ball_distance_m)} m</td></tr>}
                    {trace.events.map(event => <tr key={event.sequence} aria-selected={selectedEvent?.sequence === event.sequence}>
                        <td><button type="button" onClick={() => jump(event.elapsed_seconds, event)}>{time(event.elapsed_seconds)}</button></td>
                        <td>{title(event.event_type)}</td><td>{event.agent_id ? playerName(event.agent_id) : '—'}</td><td>{title(event.result)}</td>
                        <td>{event.event_type.startsWith('kick') ? `${fmt(event.degrees, 1)}° · ${fmt(event.power * 100, 0)}%${event.result === 'released' ?
                            ` · ${fmt(speed(event.velocity))} m/s` : ''}` :
                            event.previous_owner_id !== event.owner_id ? `${playerName(event.previous_owner_id)} → ${playerName(event.owner_id)}` : '—'}</td>
                    </tr>)}
                    {trace.event_offset + trace.events.length >= trace.counts.events && <tr><td>
                        <button type="button" onClick={() => jump(duration)}>{time(duration)}</button></td>
                        <td>Episode end</td><td>—</td><td>{episode.outcome}</td><td>—</td></tr>}
                </tbody>
            </table></div>
            {trace.counts.events > trace.event_page_size && <div className="fyp-possession-controls fyp-possession-pagination">
                <button type="button" className="fg-button" disabled={eventOffset === 0}
                    onClick={() => setEventOffset(Math.max(0, eventOffset - trace.event_page_size))}>Previous events</button>
                <span>{trace.event_offset + 1}–{trace.event_offset + trace.events.length} of {trace.counts.events}</span>
                <button type="button" className="fg-button" disabled={eventOffset + trace.event_page_size >= trace.counts.events}
                    onClick={() => setEventOffset(eventOffset + trace.event_page_size)}>Next events</button>
            </div>}
            <dl className="fyp-possession-state fyp-possession-reward" aria-label="Episode reward components">
                <div><dt>Time cost</dt><dd>{fmt(trace.end.time_cost_reward, 4)}</dd></div>
                <div><dt>Acquisition reward</dt><dd>{fmt(trace.end.acquisition_reward, 4)}</dd></div>
                {trace.end.goal_progress_reward !== undefined &&
                    <div><dt>Ball-to-goal progress reward</dt><dd>{fmt(trace.end.goal_progress_reward, 4)}</dd></div>}
                <div><dt>Terminal reward</dt><dd>{fmt(trace.end.terminal_reward, 4)}</dd></div>
                <div><dt>Total reward</dt><dd>{fmt(trace.end.reward_total, 4)}</dd></div>
            </dl>
            <details className="fyp-diagnostic-observations"><summary>Policy observations <span>{observations.length} samples</span></summary>
                <div className="fyp-possession-controls">
                    <label>Observation sample <select value={observationIndex} disabled={!observations.length}
                        onChange={event => {
                            const index = Number(event.target.value);
                            selectObservation(index, trace.observation_samples[index].elapsed_seconds);
                        }}>
                        {observations.map(sample => <option key={sample.index} value={sample.index}>
                            {sample.terminal ? 'Terminal' : `Decision ${sample.decision}`} · {time(sample.elapsed_seconds)}
                        </option>)}
                    </select></label>
                    <button type="button" className="fg-button" disabled={!observations.length} onClick={() => {
                        const sample = lastAt(observations, cursor) ?? observations[0];
                        if (sample) setObservationIndex(sample.index);
                    }}>Inspect at cursor</button>
                </div>
                {observations.length > 0 && trace.observation_index !== observationIndex && <p role="status">Loading observation…</p>}
                {observations.length > 0 && trace.observation_index === observationIndex &&
                    <div className="fyp-diagnostic-table-wrap"><table className="fyp-diagnostic-table">
                        <thead><tr><th>Index</th><th>Channel</th><th>Recorded value</th></tr></thead>
                        <tbody>{detail.observation_channels.flatMap(channel => Array.from({ length: channel.size }, (_, component) => {
                            const index = channel.start + component;
                            return <tr key={index}><td>{index}</td>
                                <td title={[channel.frame, channel.encoding].filter(Boolean).join(' · ')}>{title(channel.name)}
                                    {channel.components?.[component] ? ` · ${title(channel.components[component])}` : ''}</td>
                                <td>{trace.observation.values[index]}</td></tr>;
                        }))}</tbody>
                    </table></div>}
            </details>
            <details className="fyp-diagnostic-provenance"><summary>Recording details</summary>
                <p>{header.scene} · {header.policy_id} · {header.contract_id}</p>
                <p>Evaluation seed {header.seed} · episode seed {episode.seed}</p>
                <p>{detail.diagnostics.sampling} {detail.diagnostics.limitations}</p>
                <p>{trace.counts.states} states · {trace.counts.actions} actions · {trace.counts.observations} observations</p>
                <p>Trace SHA-256 <code>{traceHash}</code></p><p>Checkpoint SHA-256 <code>{detail.checkpoint_sha256}</code></p>
                <p>Model SHA-256 <code>{detail.model_sha256}</code></p>
                <p>Evaluation source SHA-256 <code>{detail.evaluation_source_sha256}</code></p>
            </details>
        </>}
    </div>;
}

function Pitch({ header, states, state, selectedPlayer, owner, event }: {
    header: Header; states: State[]; state: State; selectedPlayer?: number; owner: number; event?: TraceEvent;
}) {
    const scale = Math.min(284 / header.pitch_width, 183 / header.pitch_length);
    const width = header.pitch_width * scale, length = header.pitch_length * scale;
    const x = (p: Vec) => 180 + (p.x - header.pitch_centre.x) * scale;
    const y = (p: Vec) => 109 - (p.z - header.pitch_centre.z) * scale;
    const points = (positions: Vec[]) => positions.map(p => `${x(p)},${y(p)}`).join(' ');
    const history = states.filter(sample => sample.elapsed_seconds <= state.elapsed_seconds);
    return <svg viewBox="0 0 360 228" className="fyp-diagnostic-path" role="img" aria-label="Possession football pitch with player and ball trajectories">
        <rect x={180 - width / 2} y={109 - length / 2} width={width} height={length} rx="2" fill="#12372f" stroke="#668b7c" />
        <path d={`M${180 - width / 2} 109 h${width}`} stroke="#668b7c" />
        <circle cx="180" cy="109" r={2 * scale} stroke="#668b7c" fill="none" />
        {header.goals.map(goal => {
            const gx = x(goal.position), gy = y(goal.position), half = goal.opening_width * scale / 2;
            const depth = goal.position.z > header.pitch_centre.z ? -7 : 7;
            return <path key={goal.defending_team_id} d={`M${gx - half} ${gy} v${depth} h${half * 2} v${-depth}`}
                fill="none" stroke={teamColor(goal.defending_team_id)} strokeWidth="1.7" />;
        })}
        {header.roster.map(player => {
            const getPositions = (samples: State[]) => samples.flatMap(sample =>
                sample.players.filter(item => item.agent_id === player.agent_id).map(item => item.position));
            const color = teamColor(player.team_id);
            return <g key={player.agent_id} opacity={selectedPlayer === player.agent_id ? 1 : .55}>
                <polyline points={points(getPositions(states))} fill="none" stroke={color} strokeWidth="1" opacity=".3" />
                <polyline points={points(getPositions(history))} fill="none" stroke={color} strokeWidth="2" />
            </g>;
        })}
        <polyline points={points(states.map(sample => sample.ball_position))} fill="none" stroke={diagnosticColors[1]} opacity=".3" />
        <polyline points={points(history.map(sample => sample.ball_position))} fill="none" stroke={diagnosticColors[1]} strokeWidth="1.6" />
        {state.players.map(player => {
            const px = x(player.position), py = y(player.position), yaw = player.yaw_degrees * Math.PI / 180;
            const roster = header.roster.find(item => item.agent_id === player.agent_id);
            const color = teamColor(roster?.team_id ?? 0);
            return <g key={player.agent_id}><title>{roster?.name}</title>
                {owner === player.agent_id && <circle cx={px} cy={py} r="9" stroke={diagnosticColors[1]} fill="none" />}
                <circle cx={px} cy={py} r="4.5" fill={color} />
                <line x1={px} y1={py} x2={px + 13 * Math.sin(yaw)} y2={py - 13 * Math.cos(yaw)} stroke={color} strokeWidth="2.5" />
            </g>;
        })}
        <circle cx={x(state.ball_position)} cy={y(state.ball_position)} r="3" fill={diagnosticColors[1]} />
        {event && <g><title>{title(event.result)}</title>
            <circle cx={x(event.position)} cy={y(event.position)} r="7" fill="none" stroke="white" strokeDasharray="3 2" />
            {event.result === 'released' && <line x1={x(event.position)} y1={y(event.position)}
                x2={x(event.position) + event.velocity.x * 2} y2={y(event.position) - event.velocity.z * 2}
                stroke="white" strokeWidth="2" />}
        </g>}
        <text x="12" y="221" fill="currentColor" fontSize="9">World X → · World Z ↑</text>
    </svg>;
}

function OwnershipTimeline({ changes, initialOwner, cursor, duration, header, name, jump }: {
    changes: OwnershipChange[]; initialOwner: number; cursor: number; duration: number; header: Header;
    name: (id: number) => string; jump: (seconds: number) => void;
}) {
    const segments = [{ elapsed_seconds: 0, owner_id: initialOwner }, ...changes];
    return <div className="fyp-possession-ownership" aria-label="Possession timeline">
        {segments.map((segment, index) => {
            const end = segments[index + 1]?.elapsed_seconds ?? duration;
            if (end <= segment.elapsed_seconds) return null;
            const team = header.roster.find(player => player.agent_id === segment.owner_id)?.team_id;
            const label = `${name(segment.owner_id)} · ${time(segment.elapsed_seconds)} to ${time(end)}`;
            return <button key={index} type="button" style={{ flexGrow: (end - segment.elapsed_seconds) / duration,
                background: team === undefined ? '#465363' : teamColor(team) }} aria-label={label} title={label}
                onClick={() => jump(segment.elapsed_seconds)} />;
        })}
        <span style={{ left: `${100 * cursor / duration}%` }} />
    </div>;
}

function PhysicalCharts({ states, playerId, cursor, duration }: {
    states: State[]; playerId?: number; cursor: number; duration: number;
}) {
    const samples = states.flatMap(state => state.players.filter(player => player.agent_id === playerId)
        .map(player => ({ player, time: state.elapsed_seconds })));
    if (!samples.length) return null;
    const common = { times: samples.map(sample => sample.time), cursor, endTime: duration };
    const speeds = samples.map(({ player }) => speed(player.velocity));
    let turn = 0;
    const turns = samples.map(({ player }, index) => {
        if (index) turn += Math.abs((player.yaw_degrees - samples[index - 1].player.yaw_degrees + 540) % 360 - 180);
        return turn;
    });
    return <div className="fyp-possession-physical">
        <div><small>Speed (m/s)</small><Series {...common} series={[{ name: 'Horizontal speed (m/s)', values: speeds }]}
            domain={[0, Math.max(1, ...speeds)]} /></div>
        <div><small>Stamina (%)</small><Series {...common}
            series={[{ name: 'Stamina (%)', values: samples.map(({ player }) => 100 * player.stamina / player.max_stamina) }]}
            domain={[0, 100]} /></div>
        <div><small>Total turning (°)</small><Series {...common} series={[{ name: 'Total turning (degrees)', values: turns }]}
            domain={[0, Math.max(1, turn)]} /></div>
    </div>;
}

function ActionCharts({ actions, channels, group, duration, cursor }: {
    actions: Action[]; channels: Detail['action_channels']; group: string; duration: number; cursor: number;
}) {
    if (!actions.length) return <p className="fg-muted">No policy decisions for this player.</p>;
    const common = { times: actions.map(action => action.elapsed_seconds), cursor, endTime: duration, stepped: true };
    if (group === 'discrete') return <>
        {channels.filter(channel => channel.kind === 'discrete').map(channel =>
            <div key={channel.index} title={channel.meaning}><small>{title(channel.name)}</small>
                <Series {...common} series={[{ name: title(channel.name), values: actions.map(action => action.discrete[channel.index]) }]}
                    domain={channel.range} labels={channel.index === 0 ? ['Off', 'On'] : ['None', 'Kick', 'Tackle']} />
            </div>)}
    </>;
    const selected = channels.filter(channel => channel.kind === 'continuous' && (group === 'movement' ? channel.index < 3 : channel.index >= 3));
    return <>
        <Series {...common} series={selected.map(channel => ({ name: title(channel.name),
            values: actions.map(action => action.continuous[channel.index]) }))} domain={[-1, 1]} />
        <div className="fyp-diagnostic-legend">{selected.map((channel, index) =>
            <span key={channel.index} title={channel.meaning} style={{ color: diagnosticColors[index] }}>{title(channel.name)}</span>)}</div>
    </>;
}

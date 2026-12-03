import { useState } from 'react';
import { z } from 'zod';
import { fypMatchup, type FypMatchup, type FypMatchupController, type FypMatchupReceipt } from '@atlas/protocol/fyp-matchup';
import { FypReadMessage } from './fypHistory';

export type FypMatchupOptions = {
    checkpoints: { run_id: string; checkpoint_number?: number | null }[];
    baselines: { baseline_id: string; label: string }[];
};
type Lineup = FypMatchup['teamA'];
type Settings = { seed: number; episodes: number; timeScale: number };
const presetSchema = z.object({
    name: z.string().trim().min(1).max(60), matchup: fypMatchup,
    seed: z.number().int().min(0).max(2147483647), episodes: z.number().int().min(2).max(100).multipleOf(2),
    timeScale: z.number().min(1).max(5),
});
type Preset = z.infer<typeof presetSchema>;
const PRESET_KEY = 'atlas.football.fyp.matchup-presets';
const wholeTeam = (controller: FypMatchupController): Lineup => [controller, controller, controller];
const refKey = (controller: FypMatchupController) => controller.kind === 'checkpoint' ? controller.runId : controller.baselineId;
export const defaultMatchup = (runId: string): FypMatchup => ({
    teamA: wholeTeam({ kind: 'checkpoint', runId }), teamB: 'auto',
});

export function matchupAvailable(matchup: FypMatchup, options: FypMatchupOptions | undefined) {
    const available = new Set([...(options?.checkpoints ?? []).map(item => item.run_id),
        ...(options?.baselines ?? []).map(item => item.baseline_id)]);
    return [...matchup.teamA, ...(matchup.teamB === 'auto' ? [] : matchup.teamB)].every(ref => available.has(refKey(ref)));
}

export function matchupControllerLabel(matchup: FypMatchupReceipt, key: string) {
    const controller = matchup.controllers[key];
    if (controller?.kind === 'baseline') return controller.label;
    return controller?.checkpoint_number ? `C${controller.checkpoint_number}` : key;
}

function readPresets(): Preset[] {
    try {
        const raw: unknown = JSON.parse(window.localStorage.getItem(PRESET_KEY) ?? '[]');
        if (!Array.isArray(raw)) return [];
        return raw.flatMap(item => {
            const parsed = presetSchema.safeParse(item);
            return parsed.success ? [parsed.data] : [];
        });
    } catch { return []; }
}

export function FypMatchupSelector({ matchup, onChange, anchor, options, settings, onLoadSettings }: {
    matchup: FypMatchup; onChange: (matchup: FypMatchup) => void;
    anchor: { run_id: string; checkpoint_number?: number };
    options: { data?: FypMatchupOptions; loading: boolean; error?: string; refresh: () => void };
    settings: Settings; onLoadSettings: (settings: Settings) => void;
}) {
    const [expanded, setExpanded] = useState({ teamA: false, teamB: false });
    const [presets, setPresets] = useState(readPresets);
    const [name, setName] = useState('');
    const [message, setMessage] = useState('');
    const checkpoints = options.data?.checkpoints ?? [anchor];
    const choices = [
        ...checkpoints.map(item => ({ key: item.run_id, label: item.checkpoint_number ? `Checkpoint C${item.checkpoint_number}` : item.run_id,
            ref: { kind: 'checkpoint', runId: item.run_id } as const })),
        ...(options.data?.baselines ?? []).map(item => ({ key: item.baseline_id, label: item.label,
            ref: { kind: 'baseline', baselineId: item.baseline_id } as const })),
    ];
    const savePreset = () => {
        const result = presetSchema.safeParse({ name, matchup, ...settings });
        if (!result.success) { setMessage('Enter a preset name and an even episode count.'); return; }
        if (presets.some(preset => preset.name === result.data.name)) { setMessage('A preset with that name already exists.'); return; }
        try {
            const next = [...presets, result.data];
            window.localStorage.setItem(PRESET_KEY, JSON.stringify(next));
            setPresets(next);
            setName('');
            setMessage('Preset saved.');
        } catch { setMessage('The browser could not save the preset.'); }
    };
    const controllerOptions = (selected: string) => <>
        {!['auto', 'mixed'].includes(selected) && !choices.some(choice => choice.key === selected) &&
            <option value={selected} disabled>{selected} (unavailable)</option>}
        {choices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
    </>;

    return <div className="fyp-matchup">
        <div className="fyp-matchup-teams">
            {(['teamA', 'teamB'] as const).map(side => {
                const label = side === 'teamA' ? 'Team A' : 'Team B';
                const lineup = matchup[side];
                const selected = lineup === 'auto' ? 'auto'
                    : lineup.every(ref => refKey(ref) === refKey(lineup[0])) ? refKey(lineup[0]) : 'mixed';
                return <fieldset key={side}>
                    <legend>{label}</legend>
                    <label className="fyp-field">Whole team
                        <select aria-label={`${label} controller`} value={selected} onChange={event => {
                            const value = event.target.value;
                            if (value === 'auto') onChange({ ...matchup, teamB: 'auto' });
                            else {
                                const choice = choices.find(item => item.key === value);
                                if (choice) onChange({ ...matchup, [side]: wholeTeam(choice.ref) });
                            }
                        }}>
                            {side === 'teamB' && <option value="auto">Auto opponent</option>}
                            {selected === 'mixed' && <option value="mixed" disabled>Mixed lineup</option>}
                            {controllerOptions(selected)}
                        </select>
                    </label>
                    {lineup === 'auto' ? <small>Earliest compatible checkpoint before the one you opened, or random legal actions.</small> : <>
                        {selected !== 'mixed' && <button className="fg-link" type="button" aria-expanded={expanded[side]}
                            onClick={() => setExpanded({ ...expanded, [side]: !expanded[side] })}>
                            {expanded[side] ? 'Hide individual players' : 'Customize individual players'}
                        </button>}
                        {(expanded[side] || selected === 'mixed') && lineup.map((ref, index) => <label className="fyp-field" key={index}>
                            Player {index + 1}
                            <select aria-label={`${label} player ${index + 1}`} value={refKey(ref)} onChange={event => {
                                const choice = choices.find(item => item.key === event.target.value);
                                if (!choice) return;
                                const next: Lineup = [...lineup];
                                next[index] = choice.ref;
                                onChange({ ...matchup, [side]: next });
                            }}>{controllerOptions(refKey(ref))}</select>
                        </label>)}
                    </>}
                </fieldset>;
            })}
        </div>
        <FypReadMessage label="Matchup options" read={options} />
        <details className="fyp-matchup-presets">
            <summary>Matchup presets</summary>
            <div className="fyp-matchup-preset-controls">
                {presets.length > 0 && <label className="fyp-field">Load a saved preset
                    <select value="" onChange={event => {
                        const preset = presets.find(item => item.name === event.target.value);
                        if (preset) { onChange(preset.matchup); onLoadSettings(preset); setMessage(`Loaded ${preset.name}.`); }
                    }}>
                        <option value="" disabled>Select a preset</option>
                        {presets.map(preset => <option key={preset.name} value={preset.name}>{preset.name}</option>)}
                    </select>
                </label>}
                <label className="fyp-field">Preset name<input maxLength={60} value={name} onChange={event => setName(event.target.value)} /></label>
                <button className="fg-button" type="button" disabled={!name.trim()} onClick={savePreset}>Save preset</button>
            </div>
            {message && <p className="fg-muted" role="status">{message}</p>}
        </details>
    </div>;
}

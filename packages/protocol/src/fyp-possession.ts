const finishingLessons = ['intro', 'recovery', 'expanded', 'full'] as const;
const acquisitionLessons = ['stationary', 'moving', 'mixed'] as const;

export const fypPossessionLessonNames = [...finishingLessons, ...acquisitionLessons] as const;
export type FypPossessionLesson = typeof fypPossessionLessonNames[number];

export function fypPossessionLessons(policyId: string | undefined, environmentId: string | undefined): {
    options: readonly FypPossessionLesson[];
    evaluationDefault: FypPossessionLesson;
} | undefined {
    if (policyId !== 'football-possession') return;
    if (environmentId === 'finish-from-possession') return { options: finishingLessons, evaluationDefault: 'full' };
    if (environmentId === 'acquire-and-finish') return { options: acquisitionLessons, evaluationDefault: 'mixed' };
}

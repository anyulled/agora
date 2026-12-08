import type { PollOption, RatingScaleConfig } from '@agora/contracts';

/**
 * Generates discrete rating scale options and normalized config (defaults to 1..5).
 */
export function buildRatingPollOptions(scale?: Partial<RatingScaleConfig>): {
  options: PollOption[];
  ratingScale: RatingScaleConfig;
} {
  const min = scale?.min ?? 1;
  const max = scale?.max ?? 5;
  if (
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(max) ||
    min < 0 ||
    max <= min ||
    max - min > 9
  ) {
    throw new Error(
      'Rating scale requires integer bounds with 0 <= min < max and at most 10 steps',
    );
  }

  const minLabel = scale?.minLabel?.trim() || undefined;
  const maxLabel = scale?.maxLabel?.trim() || undefined;
  const options: PollOption[] = [];
  for (let value = min; value <= max; value++) {
    let label = String(value);
    if (value === min && minLabel) {
      label = `${value} — ${minLabel}`;
    } else if (value === max && maxLabel) {
      label = `${value} — ${maxLabel}`;
    }
    options.push({ id: String(value), label });
  }

  return {
    options,
    ratingScale: { min, max, minLabel, maxLabel },
  };
}

function calculateYearsOfExperience(experience, now = new Date()) {
  if (!Array.isArray(experience) || experience.length === 0) return 0;

  const intervals = experience
    .map((item) => {
      const start = item?.startDate ? new Date(item.startDate) : null;
      if (!start || Number.isNaN(start.getTime())) return null;

      const end = item?.current || !item?.endDate ? now : new Date(item.endDate);
      if (Number.isNaN(end.getTime())) return null;

      const startMonth = start.getUTCFullYear() * 12 + start.getUTCMonth();
      const endMonth = end.getUTCFullYear() * 12 + end.getUTCMonth();
      if (endMonth < startMonth) return null;

      return [startMonth, endMonth];
    })
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0]);

  if (intervals.length === 0) return 0;

  let totalMonths = 0;
  let [mergedStart, mergedEnd] = intervals[0];

  intervals.slice(1).forEach(([start, end]) => {
    if (start <= mergedEnd + 1) {
      mergedEnd = Math.max(mergedEnd, end);
      return;
    }

    totalMonths += mergedEnd - mergedStart + 1;
    [mergedStart, mergedEnd] = [start, end];
  });

  totalMonths += mergedEnd - mergedStart + 1;
  return Math.floor(totalMonths / 12);
}

module.exports = { calculateYearsOfExperience };

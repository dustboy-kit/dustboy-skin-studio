// The simulator has no PM1 of its own: 0.7 x PM2.5, about what the PMS sensors report.
export const simPm1 = (pm25: number) => Math.round(pm25 * 0.7);

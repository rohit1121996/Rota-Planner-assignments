export type { AppRouter } from "../../../apps/api/src/router";

export type Load = {
  memberId: string;
  name: string;
  shifts: number;
  weekendShifts: number;
  nightShifts: number;
  weightedLoad: number;
};

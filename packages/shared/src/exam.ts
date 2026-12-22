/**
 * Theory and practical examination rules shared by the API and the web app.
 */

/** Practical (road / yard) test: assessed criteria with their maximum points (ASSUMPTION: Ministry to confirm the national list). */
export const PRACTICAL_CRITERIA = [
  { code: 'PRE_DRIVE', label: 'Pre-drive checks (seat, mirrors, belt, vehicle condition)', maxPoints: 10 },
  { code: 'MOVING_OFF', label: 'Moving off and stopping (observation, signal, smooth control)', maxPoints: 10 },
  { code: 'VEHICLE_CONTROL', label: 'Vehicle control (clutch, gears, steering, braking)', maxPoints: 15 },
  { code: 'OBSERVATION', label: 'Observation and mirror use', maxPoints: 15 },
  { code: 'SIGNALLING', label: 'Signalling and positioning', maxPoints: 10 },
  { code: 'JUNCTIONS', label: 'Junctions, roundabouts and right of way', maxPoints: 15 },
  { code: 'SPEED', label: 'Speed appropriate to limits and conditions', maxPoints: 10 },
  { code: 'MANOEUVRES', label: 'Manoeuvres (parking, reversing, turning in the road)', maxPoints: 15 },
] as const;

/** Faults that fail the practical test regardless of the score. */
export const PRACTICAL_CRITICAL_FAULTS = [
  { code: 'COLLISION', label: 'Collision or mounting the kerb dangerously' },
  { code: 'EXAMINER_INTERVENTION', label: 'Examiner had to intervene (dual control or verbal) to prevent danger' },
  { code: 'RED_LIGHT_STOP_SIGN', label: 'Failed to stop at a red light or STOP sign' },
  { code: 'PEDESTRIAN_PRIORITY', label: 'Failed to give way to pedestrians at a crossing' },
  { code: 'DANGEROUS_OVERTAKING', label: 'Dangerous overtaking or crossing a solid line' },
  { code: 'WRONG_WAY', label: 'Driving against the direction of traffic / no-entry' },
  { code: 'SERIOUS_SPEEDING', label: 'Serious speeding' },
  { code: 'LOSS_OF_CONTROL', label: 'Loss of control of the vehicle' },
] as const;

export type PracticalCriterionCode = (typeof PRACTICAL_CRITERIA)[number]['code'];
export type PracticalCriticalFaultCode = (typeof PRACTICAL_CRITICAL_FAULTS)[number]['code'];

/** ASSUMPTION: practical pass mark 70 % of the sheet points with no critical fault. */
export const PRACTICAL_PASS_MARK = 70;

export interface PracticalSheetScore {
  score: number;
  passed: boolean;
  criticalFault: boolean;
}

/** Score of a grading sheet: percentage of points; any critical fault fails automatically. */
export function scorePracticalSheet(criteria: { points: number; maxPoints: number }[], criticalFaults: string[], passMark = PRACTICAL_PASS_MARK): PracticalSheetScore {
  const max = criteria.reduce((a, c) => a + Math.max(0, c.maxPoints), 0);
  const got = criteria.reduce((a, c) => a + Math.min(Math.max(0, c.points), Math.max(0, c.maxPoints)), 0);
  const score = max ? Math.round((got / max) * 100) : 0;
  const criticalFault = criticalFaults.length > 0;
  return { score, passed: !criticalFault && score >= passMark, criticalFault };
}

/** Proctoring violation types reported by the CBT kiosk. */
export const PROCTOR_VIOLATIONS = ['FULLSCREEN_EXIT', 'TAB_HIDDEN', 'WINDOW_BLUR', 'PHONE_DETECTED', 'FACE_ABSENT', 'MULTIPLE_PEOPLE', 'CAMERA_OFF', 'SCREENSHOT_KEY'] as const;
export type ProctorViolation = (typeof PROCTOR_VIOLATIONS)[number];

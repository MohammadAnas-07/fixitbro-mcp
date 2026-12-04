export interface SlowRegex {
  where: string;
  source: string;
  flags: string;
  ms: number;
  sample: string;
}
export function regexLiterals(roots: string[]): { where: string; source: string; flags: string }[];
export function audit(roots: string[], n?: number): SlowRegex[];

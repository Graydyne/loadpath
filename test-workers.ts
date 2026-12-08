/*
 * How `bun run test` shares the machine. Each Vitest worker is a process whose ccx runs draw on its
 * own core pool (LOADPATH_SOLVER_CORES, read by @loadpath/solver-calculix), so workers × cores per
 * worker is every solver thread the run can ask for at once. Vitest 5 runs one worker per core
 * (`maxWorkers` defaults to all available parallelism when not watching), so one core per worker
 * keeps the whole run within the machine, whatever its size; tests solve small meshes, where more
 * threads buy little.
 */

/** Vitest 5's default worker count for `vitest run`: every core. */
export const defaultWorkers = (cores: number): number => Math.max(cores, 1)

export const CORES_PER_WORKER = 1

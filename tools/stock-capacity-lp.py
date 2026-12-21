"""Local research oracle, not a runtime dependency or user-photo endpoint."""
import json
import sys
import time

import numpy as np
import scipy
from scipy.optimize import linprog
from scipy.sparse import csr_matrix


def run(spec):
    costs = np.asarray(spec["costs"], dtype=np.float64)
    caps = np.asarray(spec["caps"], dtype=np.int32)
    if costs.ndim != 2 or costs.shape[1] != len(caps) or not np.isfinite(costs).all():
        raise ValueError("need a finite per-peg × material cost matrix")
    n, k = costs.shape
    if not (1 <= n <= 4096 and 1 <= k <= 24) or (caps < 0).any() or caps.sum() < n:
        raise ValueError("out of research bounds or no feasible stock")
    cols = np.arange(n * k)
    ones = np.ones(n * k)
    # After negating one side this is a directed bipartite incidence
    # matrix, so integer capacities admit an integral basic solution.
    pegs = csr_matrix((ones, (np.repeat(np.arange(n), k), cols)), shape=(n, n * k))
    bins = csr_matrix((ones, (np.tile(np.arange(k), n), cols)), shape=(k, n * k))
    start = time.perf_counter()
    sol = linprog(costs.ravel(), A_ub=bins, b_ub=caps, A_eq=pegs, b_eq=np.ones(n), method="highs-ds")
    elapsed = (time.perf_counter() - start) * 1000
    if not sol.success:
        raise ValueError(f"infeasible research LP: {sol.message}")
    integer = np.round(sol.x)
    residue = float(np.max(np.abs(sol.x - integer)))
    if residue > 1e-7:
        raise ValueError("fractional solution exceeds the threshold")
    integer = integer.astype(np.int32).reshape(n, k)
    if np.any(integer.sum(axis=1) != 1) or np.any(integer.sum(axis=0) > caps):
        raise ValueError("solver result violates the physical facts")
    return dict(assign=np.argmax(integer, axis=1).tolist(), cost=float(sol.fun),
                solverMs=elapsed, fractionalResidue=residue, scipy=scipy.__version__, numpy=np.__version__)


if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin))))

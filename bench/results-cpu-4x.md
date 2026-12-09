# Benchmark results

js-framework-benchmark operations (keyed), headless Chrome 158.0.8127.108, Apple M4, 4× CPU throttling.
Median of 15 runs per operation; each run reloads the page and does the warmups first.
Time: from click() until synchronous work and microtasks are done, plus a forced style/layout (no paint).
Ratios in parentheses are relative to the fastest framework for that operation.

| operation | rezor | solid | octane |
| --- | --- | --- | --- |
| create rows (1k) | 43.70 ms (1.00) | 44.60 ms (1.02) | 44.70 ms (1.02) |
| replace all rows (1k) | 49.90 ms (1.00) | 50.60 ms (1.01) | 50.30 ms (1.01) |
| partial update (every 10th of 1k) | 10.80 ms (1.01) | 11.40 ms (1.07) | 10.70 ms (1.00) |
| select row | 0.10 ms (1.00) | 0.20 ms (2.00) | 0.10 ms (1.00) |
| swap rows | 3.40 ms (1.17) | 2.90 ms (1.00) | 3.30 ms (1.14) |
| remove row | 3.00 ms (1.00) | 3.10 ms (1.03) | 3.00 ms (1.00) |
| create many rows (10k) | 433.20 ms (1.00) | 445.70 ms (1.03) | 434.60 ms (1.00) |
| append rows (1k to 1k) | 48.50 ms (1.00) | 49.10 ms (1.01) | 48.60 ms (1.00) |
| clear rows (1k) | 5.40 ms (1.00) | 6.10 ms (1.13) | 5.50 ms (1.02) |
| **geometric mean (vs fastest)** | **1.02** | **1.12** | **1.02** |
| **bundle (min + gzip)** | 6.5 KB | 23.4 KB | 19.3 KB |

Versions: @rezor/web (this repo), Solid 2.0 (the official `solid-next` implementation), Octane 0.31.0 (TSRX, Strong mode enabled, [upstream keyed implementation](https://github.com/krausest/js-framework-benchmark/tree/master/frameworks/keyed/octane)). Reproduce with `pnpm bench 15`.

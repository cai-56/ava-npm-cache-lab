-- AVA exposes the single CSV as "data". Recompute from the three measured
-- times independently of the totals and differences in the exported CSV.
WITH paired AS (
  SELECT fixture, pair_id, install_order,
         restore_ns + warm_ci_ns - cold_ci_ns AS diff,
         warm_total_ns = restore_ns + warm_ci_ns AND
         delta_ns = restore_ns + warm_ci_ns - cold_ci_ns AS valid
  FROM data
)
SELECT fixture,
       COUNT(*)::INTEGER AS n,
       COUNT(DISTINCT pair_id)::INTEGER AS distinct_pairs,
       COUNT(*) FILTER (WHERE valid)::INTEGER AS verified,
       COUNT(*) FILTER (WHERE diff > 0)::INTEGER AS slower,
       MEDIAN(diff)::DOUBLE AS median_ns,
       MEDIAN(diff) FILTER (WHERE install_order = 'cold-first') AS cold_first_ns,
       MEDIAN(diff) FILTER (WHERE install_order = 'warm-first') AS warm_first_ns
FROM paired
GROUP BY fixture
ORDER BY fixture;

-- Waiting: page and story loads in the browser, captures and blocked time in the service.
SELECT event_name AS event, attributes->>'kind' AS kind, attributes->>'mode' AS mode,
       coalesce(attributes->>'engine', '-') AS engine, count(*) AS n,
       round(approx_percentile_cont((attributes->>'duration_ms')::DOUBLE, 0.5)) AS p50_ms,
       round(approx_percentile_cont((attributes->>'duration_ms')::DOUBLE, 0.95)) AS p95_ms,
       round(approx_percentile_cont((attributes->>'wait_ms')::DOUBLE, 0.95)) AS p95_wait_ms
FROM logs
WHERE event_name IN ('perf.host_boot', 'perf.navigation', 'perf.lcp', 'perf.frame_load',
                     'perf.snapshot_capture', 'perf.canvas_render', 'perf.service_stall')
  AND coalesce(attributes->>'automated', 'false') = 'false'
  AND coalesce(attributes->>'outcome', '') <> 'abandoned'
  AND (service = 'construct' OR attributes->>'build' IS NOT NULL)
GROUP BY 1, 2, 3, 4 ORDER BY 1, n DESC

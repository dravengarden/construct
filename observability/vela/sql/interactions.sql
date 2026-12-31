-- Taps and keys of 40 ms or more: where their latency goes.
SELECT attributes->>'form' AS form, attributes->>'engine' AS engine, attributes->>'view' AS view,
       attributes->>'kind' AS kind, attributes->>'part' AS part, count(*) AS n,
       round(approx_percentile_cont((attributes->>'duration_ms')::DOUBLE, 0.75)) AS p75_ms,
       max((attributes->>'duration_ms')::DOUBLE) AS worst_ms,
       round(avg((attributes->>'input_ms')::DOUBLE)) AS input_ms,
       round(avg((attributes->>'handler_ms')::DOUBLE)) AS handler_ms,
       round(avg((attributes->>'present_ms')::DOUBLE)) AS present_ms
FROM logs
WHERE event_name = 'perf.interaction' AND attributes->>'automated' = 'false'
GROUP BY 1, 2, 3, 4, 5 ORDER BY p75_ms DESC LIMIT 20

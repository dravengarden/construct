-- Main-thread stalls by cause, the most total time first. A timer (WebKit) sees no script.
SELECT attributes->>'form' AS form, attributes->>'engine' AS engine, attributes->>'phase' AS phase,
       attributes->>'kind' AS during,
       coalesce(attributes->>'script_at', attributes->>'script_type', attributes->>'detector') AS source,
       count(*) AS n, sum((attributes->>'duration_ms')::DOUBLE) AS total_ms,
       round(approx_percentile_cont((attributes->>'duration_ms')::DOUBLE, 0.95)) AS p95_ms,
       round(avg((attributes->>'script_ms')::DOUBLE)) AS script_ms,
       round(avg((attributes->>'layout_ms')::DOUBLE)) AS layout_ms,
       round(avg((attributes->>'forced_ms')::DOUBLE)) AS forced_ms
FROM logs
WHERE event_name = 'perf.stall' AND attributes->>'automated' = 'false'
GROUP BY 1, 2, 3, 4, 5 ORDER BY total_ms DESC LIMIT 20

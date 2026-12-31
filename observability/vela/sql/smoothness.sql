-- Pan and zoom. hitch_pct: share of the gesture time in which a frame was late.
SELECT attributes->>'form' AS form, attributes->>'engine' AS engine, attributes->>'view' AS view,
       attributes->>'gesture' AS gesture, count(*) AS n,
       round(approx_percentile_cont((attributes->>'p50_ms')::DOUBLE, 0.5)) AS typical_frame_ms,
       round(approx_percentile_cont((attributes->>'duration_ms')::DOUBLE, 0.75)) AS p75_of_p95_ms,
       max((attributes->>'max_ms')::DOUBLE) AS worst_ms,
       round(100 * sum((attributes->>'hitch_ms')::DOUBLE) / nullif(sum((attributes->>'total_ms')::DOUBLE), 0), 1) AS hitch_pct
FROM logs
WHERE event_name = 'perf.pan_frame' AND attributes->>'automated' = 'false'
GROUP BY 1, 2, 3, 4 ORDER BY n DESC

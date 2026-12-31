-- One row for each deployed build: compare a release with the one before it.
SELECT attributes->>'build' AS build, attributes->>'form' AS form, attributes->>'engine' AS engine,
       to_char(to_timestamp_millis(min(ts_ms)), '%Y-%m-%d %H:%M') AS first_seen,
       round(sum((attributes->>'duration_ms')::DOUBLE) FILTER (WHERE event_name = 'perf.page') / 60000, 1) AS visible_min,
       round(sum((attributes->>'stall_ms')::DOUBLE) FILTER (WHERE event_name = 'perf.page')
         / nullif(sum((attributes->>'duration_ms')::DOUBLE) FILTER (WHERE event_name = 'perf.page') / 60000, 0)) AS stall_ms_per_min,
       round(100 * sum((attributes->>'hitch_ms')::DOUBLE)
         / nullif(sum((attributes->>'total_ms')::DOUBLE), 0), 1) AS hitch_pct,
       sum((attributes->>'interactions')::BIGINT) AS interactions,
       sum((attributes->>'slow_interactions')::BIGINT) AS slow_interactions
FROM logs
WHERE service = 'construct-host' AND attributes->>'automated' = 'false'
GROUP BY 1, 2, 3 ORDER BY min(ts_ms) DESC LIMIT 20

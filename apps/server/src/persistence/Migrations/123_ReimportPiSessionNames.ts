import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Pi and OmO name a session after it starts, and imports once kept the name they first saw.
// Forgetting the recorded transcripts of run-less imports makes the next scan read them again.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE provider_session_runtime
    SET runtime_payload_json = json_remove(runtime_payload_json, '$.importedTranscripts')
    WHERE provider_name IN ('pi', 'omo')
      AND json_valid(runtime_payload_json)
      AND json_type(runtime_payload_json, '$.importedTranscripts') = 'array'
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs AS run
        WHERE run.thread_id = provider_session_runtime.thread_id
      )
  `;
});

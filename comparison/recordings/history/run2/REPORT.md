# Claude Code: stock install vs. our router (listen mode)

Reference: `comparison/recordings/reference` (5 requests) · Ours: `comparison/recordings/ours` (5 requests)

## Request sequence

| # | Reference | Ours |
|---|---|---|
| 1 | HEAD /api/hello [-] → 404   | HEAD /api/hello [-] → 200   |
| 2 | POST /v1/messages [helper] → 200 end_turn ["text"] | POST /v1/messages [helper] → 200 end_turn ["text"] |
| 3 | POST /v1/messages [agent] → 200 tool_use ["text","tool_use"] | POST /v1/messages [agent] → 200 tool_use ["text","tool_use"] |
| 4 | POST /v1/messages [agent] → 200 tool_use ["tool_use"] | POST /v1/messages [agent] → 200 tool_use ["tool_use"] |
| 5 | POST /v1/messages [agent] → 200 end_turn ["text"] | POST /v1/messages [agent] → 200 end_turn ["text"] |

## Per-request comparison

### Ref #1 HEAD /api/hello [-] ↔ ours #1
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Response status: ref 404 / ours 200
- Latency: ref 505 ms / ours 17 ms

### Ref #2 POST /v1/messages [helper] ↔ ours #2
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Tools: same 0
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":1052,"cacheCreate":0,"cacheRead":0,"out":15}` / ours `{"in":1229,"cacheCreate":0,"cacheRead":0,"out":7}`
- Text: ref `{"title": "hello.py print script"}` / ours `{"title":"hello.py"}`
- Latency: ref 1530 ms / ours 23 ms

### Ref #3 POST /v1/messages [agent] ↔ ours #3
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":18628,"cacheRead":0,"out":114}` / ours `{"in":17248,"cacheCreate":0,"cacheRead":0,"out":41}`
- Text: ref `I'll create the file and run it.` / ours `I'll create the file and run it.`
- Latency: ref 3909 ms / ours 8042 ms

### Ref #4 POST /v1/messages [agent] ↔ ours #4
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":156,"cacheRead":18628,"out":89}` / ours `{"in":17415,"cacheCreate":0,"cacheRead":0,"out":33}`
- Latency: ref 3366 ms / ours 7626 ms

### Ref #5 POST /v1/messages [agent] ↔ ours #5
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×16` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×5` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":96,"cacheRead":18784,"out":73}` / ours `{"in":17536,"cacheCreate":0,"cacheRead":0,"out":52}`
- Text: ref `Created `/tmp/cmp/ref/work/hello.py`:  ```python print("Hello from Claude Code") ```  Running `python3 hello.py` outputs:  ``` Hello from Claude Code ```` / ours `Created `/tmp/cmp/ours/work/hello.py`:  ```python print("Hello from Claude Code") ```  Running `python3 hello.py` outputs:  ``` Hello from Claude Code ````
- Latency: ref 2382 ms / ours 6856 ms

## Outcome
- Reference hello.py: `print("Hello from Claude Code")`
- Ours hello.py: `print("Hello from Claude Code")`

# Claude Code: stock install vs. our router (listen mode)

Reference: `comparison/recordings/reference` (5 requests) · Ours: `comparison/recordings/before-fix/ours` (3 requests)

## Request sequence

| # | Reference | Ours |
|---|---|---|
| 1 | HEAD /api/hello [-] → 404   | POST /v1/messages [agent] → 200 tool_use ["text","tool_use"] |
| 2 | POST /v1/messages [helper] → 200 end_turn ["text"] | POST /v1/messages [agent] → 200 tool_use ["tool_use"] |
| 3 | POST /v1/messages [agent] → 200 tool_use ["text","tool_use"] | POST /v1/messages [agent] → 200 end_turn ["text"] |
| 4 | POST /v1/messages [agent] → 200 tool_use ["tool_use"] | — |
| 5 | POST /v1/messages [agent] → 200 end_turn ["text"] | — |

## Per-request comparison

### Ref #1 HEAD /api/hello [-] ↔ **missing in ours**

### Ref #2 POST /v1/messages [helper] ↔ **missing in ours**

### Ref #3 POST /v1/messages [agent] ↔ ours #1
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): 
  - line 21: ref `hem:\nCronCreate\nCronDelete\nCronList\nDesignSync\nEnterPlanMode\nEnter` / ours `hem:\nCronCreate\nCronDelete\nCronList\nEnterPlanMode\nEnter`
- Tools: same 13
- Deferred tools: only ref ["DesignSync"], only ours []
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `content_block_delta text_delta` → `content_block_stop` → `content_block_start ["id","input","name","type"]` → `content_block_delta input_json_delta` → `content_block_stop` → `message_delta delta=["stop_reason","stop_sequence"] usage=["input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":18628,"cacheRead":0,"out":114}` / ours `{"in":0,"out":31}`
- Text: ref `I'll create the file and run it.` / ours `I'll create the file and run it.`
- Latency: ref 3909 ms / ours 8443 ms

### Ref #4 POST /v1/messages [agent] ↔ ours #2
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): 
  - line 18: ref `hem:\nCronCreate\nCronDelete\nCronList\nDesignSync\nEnterPlanMode\nEnter` / ours `hem:\nCronCreate\nCronDelete\nCronList\nEnterPlanMode\nEnter`
  - line 37: ref `     },` / ours `     }`
  - line 38: ref `     "caller": {` / ours `    }`
  - line 39: ref `      "type": "direct"` / ours `   ]`
  - line 40: ref `     }` / ours `  },`
  - line 41: ref `    }` / ours `  {`
  - line 42: ref `   ]` / ours `   "role": "user",`
  - line 43: ref `  },` / ours `   "content": [`
  - line 44: ref `  {` / ours `    {`
  - line 45: ref `   "role": "user",` / ours `     "tool_use_id": "<TOOL_ID>",`
  - line 46: ref `   "content": [` / ours `     "type": "tool_result",`
  - line 47: ref `    {` / ours `     "content": "File created successfully at: <WORKDIR>/hello.py (file state is current in your context — no need to Read it back)",`
  - line count: ref 633 / ours 630
- Tools: same 13
- Deferred tools: only ref ["DesignSync"], only ours []
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["id","input","name","type"]` → `content_block_delta input_json_delta` → `content_block_stop` → `message_delta delta=["stop_reason","stop_sequence"] usage=["input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":156,"cacheRead":18628,"out":89}` / ours `{"in":0,"out":25}`
- Latency: ref 3366 ms / ours 25840 ms

### Ref #5 POST /v1/messages [agent] ↔ ours #3
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): 
  - line 18: ref `hem:\nCronCreate\nCronDelete\nCronList\nDesignSync\nEnterPlanMode\nEnter` / ours `hem:\nCronCreate\nCronDelete\nCronList\nEnterPlanMode\nEnter`
  - line 37: ref `     },` / ours `     }`
  - line 38: ref `     "caller": {` / ours `    }`
  - line 39: ref `      "type": "direct"` / ours `   ]`
  - line 40: ref `     }` / ours `  },`
  - line 41: ref `    }` / ours `  {`
  - line 42: ref `   ]` / ours `   "role": "user",`
  - line 43: ref `  },` / ours `   "content": [`
  - line 44: ref `  {` / ours `    {`
  - line 45: ref `   "role": "user",` / ours `     "tool_use_id": "<TOOL_ID>",`
  - line 46: ref `   "content": [` / ours `     "type": "tool_result",`
  - line 47: ref `    {` / ours `     "content": "File created successfully at: <WORKDIR>/hello.py (file state is current in your context — no need to Read it back)"`
  - line count: ref 661 / ours 655
- Tools: same 13
- Deferred tools: only ref ["DesignSync"], only ours []
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×16` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_reason":"object","stop_sequence":"object","type":"string","usage":["string"]}` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×5` → `content_block_stop` → `message_delta delta=["stop_reason","stop_sequence"] usage=["input_tokens","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":96,"cacheRead":18784,"out":73}` / ours `{"in":0,"out":39}`
- Text: ref `Created `/tmp/cmp/ref/work/hello.py`:  ```python print("Hello from Claude Code") ```  Running `python3 hello.py` outputs:  ``` Hello from Claude Code ```` / ours `Created `/tmp/cmp/ours/work/hello.py`:  ```python print("Hello from Claude Code") ```  Running `python3 hello.py` outputs:  ``` Hello from Claude Code ````
- Latency: ref 2382 ms / ours 9852 ms

## Outcome
- Reference hello.py: `print("Hello from Claude Code")`
- Ours hello.py: `print("Hello from Claude Code")`

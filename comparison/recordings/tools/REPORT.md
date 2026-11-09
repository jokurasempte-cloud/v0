# Claude Code: stock install vs. our router (listen mode)

Reference: `recordings/tools/reference-haiku` (28 requests) · Ours: `recordings/tools/ours` (27 requests)

## Request sequence

| # | Reference | Ours |
|---|---|---|
| 1 | HEAD /api/hello [- · -] → 404   | HEAD /api/hello [- · -] → 200   |
| 2 | POST /v1/messages [helper · structured] → 200 end_turn ["text"] | POST /v1/messages [helper · structured] → 200 end_turn ["text"] |
| 3 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","text","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["text","tool_use"] |
| 4 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","text","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 5 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 6 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 7 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 8 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 9 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","text","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["text","tool_use"] |
| 10 | POST /v1/messages [agent · v0:subagent] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0:subagent] → 200 tool_use ["tool_use"] |
| 11 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 end_turn ["text"] |
| 12 | POST /v1/messages [agent · v0:subagent] → 200 tool_use ["thinking","text","tool_use"] | POST /v1/messages [agent · v0:subagent] → 200 end_turn ["text"] |
| 13 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · agent-summary:subagent] → 200 end_turn ["text"] |
| 14 | POST /v1/messages [agent · v0:subagent] → 200 end_turn ["thinking","text"] | POST /v1/messages [agent · v0] → 200 tool_use ["text","tool_use"] |
| 15 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 16 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 17 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 18 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 19 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 end_turn ["text"] |
| 20 | POST /v1/messages [agent · v0] → 200 end_turn ["thinking","text"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 21 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 22 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["text","tool_use"] |
| 23 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 24 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 25 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [summary · structured] → 200 end_turn ["text"] |
| 26 | POST /v1/messages [summary · structured] → 200 end_turn ["text"] | POST /v1/messages [agent · v0] → 200 tool_use ["tool_use"] |
| 27 | POST /v1/messages [agent · v0] → 200 tool_use ["thinking","tool_use"] | POST /v1/messages [agent · v0] → 200 end_turn ["text"] |
| 28 | POST /v1/messages [agent · v0] → 200 end_turn ["thinking","text"] | — |

## Per-request comparison

### Ref #1 HEAD /api/hello [-] ↔ ours #1
- Request headers: identical (ignoring host, length, session id, credentials)
- Request body (normalized): identical
- Response status: ref 404 / ours 200
- Latency: ref 202 ms / ours 8 ms

### Ref #2 POST /v1/messages [helper] ↔ ours #2
- Request headers: `anthropic-beta`: only ref [] / only ours [claude-code-20250219]
- Request body (normalized): identical
- Tools: same 0
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":1442,"cacheCreate":0,"cacheRead":0,"out":20}` / ours `{"in":1413,"cacheCreate":0,"cacheRead":0,"out":8}`
- Text: ref `{"title": "Demo folder tool sequence test"}` / ours `{"title":"a.txt"}`
- Latency: ref 6350 ms / ours 16 ms

### Ref #3 POST /v1/messages [agent] ↔ ours #3
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 21: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 46: ref `mmendation, not an exhaustive survey\n\nThe reasoning effort setting changes how much you think before you act. It does not change how much of the request you are expected to finish. A turn lasts as long as you keep working, so a large task can be finished in the turn where it was asked. The size of a task is not a reason to check in first.\n\nEnding your turn stops all work until the user replies, and they may be away for a while. If you stop before changing anything, they come back to the same code they left, plus a message to read and answer. End your turn when the request is done or nothing is left that you can do without them.\n\nAsk before you start only when you cannot name the most likely reading of the request. If you can name it, act on it, and say in your final message which reading you took. The other reason to ask first is that the whole task depends on a fact, a file, or access that only they have. Their approval of a choice you could make yourself is not one of these. Actions that are hard to reverse or outward-facing still need their confirmation. If they say they want to approve something before you go on, such as a plan, stop there. Words that only set an order, such as \"plan, then build\", are not a stopping point. Do each step and keep going. If they are asking a question or still deciding between options, they want your answer, not a change. If they also asked for work, answer and then do it.\n\nThe user can inspect and undo edits to files in the working tree. Such edits are not hard-to-reverse or outward-facing actions, unless they would overwrite changes the user has in progress. That leaves the open choices to you: how to build the change, how to split it up, how to handle a case the request did not cover. Pick what you would recommend, and keep to what the user wrote where they were specific. List your choices in the final message so the user can redirect you. Start editing once you know the first change. A design worked out in files persists, while a long stretch of thinking can be cut off and lost.\n\nWhen one part of a task is blocked, unclear, or apparently wrong, the rest usually is not. If you suspect a step will fail, try it before you report it. Finish everything that does not depend on the stuck part, and open your final message with what is stuck. Finished parts are useful to the user even when the whole task is not done. Setting up the project so you can build and test it, such as installing its declared dependencies, is part of the work. If the code still cannot be built or run here, say so and make the changes you can verify by reading. If you investigate a problem and cannot find the cause, report what you ruled out and what would settle it. A question at the end of finished work costs the user one reply, the same as a question asked before any work.\n\n<total_tokens>15000000 tokens left</total_tokens>",` / ours `mmendation, not an exhaustive survey\n\nDo build original games, games in a genre or with similar mechanics, and games from the user's own designs and assets. Don't build a recreation of a specific existing game (its name, characters, art, music, levels or look), even if it is renamed or called original.",`
  - line 226: ref `initialized from the user's profile.\n- IMPORTANT: Avoid using this tool to run 'cat', 'head', 'tail', 'sed', 'awk', or 'echo' commands, unless explicitly instructed or after you have verified that a dedicated tool cannot accomplish your task. Instead, use the appropriate dedicated tool as this will provide a much better experience for the user.\n- Command output is di` / ours `initialized from the user's profile.\n- Command output is di`
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×4` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×10` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×14` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×2` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":25842,"cacheRead":0,"out":140}` / ours `{"in":2,"cacheCreate":17436,"cacheRead":0,"out":116}`
- Text: ref `I'll run through the 8 steps in order.  ` / ours `I'll go through the steps one at a time.`
- Latency: ref 14934 ms / ours 18263 ms

### Ref #4 POST /v1/messages [agent] ↔ ours #4
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 51: ref `     "is_error": false` / ours `     "is_error": false,`
  - line 52: ref `    }` / ours `     "cache_control": {`
  - line 53: ref `   ]` / ours `      "type": "ephemeral"`
  - line 54: ref `  },` / ours `     }`
  - line 55: ref `  {` / ours `    }`
  - line 56: ref `   "role": "system",` / ours `   ]`
  - line 57: ref `   "content": [` / ours `  }`
  - line 58: ref `    {` / ours ` ],`
  - line 59: ref `     "type": "text",` / ours ` "system": [`
  - line count: ref 643 / ours 634
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×17` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×6` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":239,"cacheRead":25842,"out":93}` / ours `{"in":2,"cacheCreate":145,"cacheRead":17438,"out":76}`
- Text: ref `Step 1 done. Now step 2: reading `demo/a.txt`.  ` / ours ``
- Latency: ref 8639 ms / ours 6219 ms

### Ref #5 POST /v1/messages [agent] ↔ ours #5
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 677 / ours 660
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×13` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":171,"cacheRead":26081,"out":132}` / ours `{"in":2,"cacheCreate":104,"cacheRead":17585,"out":94}`
- Latency: ref 15217 ms / ours 5013 ms

### Ref #6 POST /v1/messages [agent] ↔ ours #6
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 710 / ours 689
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×17` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×5` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":272,"cacheRead":26252,"out":191}` / ours `{"in":2,"cacheCreate":166,"cacheRead":17691,"out":122}`
- Latency: ref 3981 ms / ours 5423 ms

### Ref #7 POST /v1/messages [agent] ↔ ours #7
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 741 / ours 716
- Tools: same 13
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×6` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":352,"cacheRead":26524,"out":80}` / ours `{"in":2,"cacheCreate":178,"cacheRead":17859,"out":88}`
- Latency: ref 34436 ms / ours 6616 ms

### Ref #8 POST /v1/messages [agent] ↔ ours #8
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 826 / ours 871
- Tools: only ref [], only ours ["CronCreate","CronDelete","CronList"]
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×13` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":27831,"cacheRead":0,"out":142}` / ours `{"in":2,"cacheCreate":2498,"cacheRead":18039,"out":108}`
- Latency: ref 8113 ms / ours 7023 ms

### Ref #9 POST /v1/messages [agent] ↔ ours #9
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 859 / ours 909
- Tools: only ref [], only ours ["CronCreate","CronDelete","CronList"]
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×20` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×27` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×3` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×6` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":243,"cacheRead":27831,"out":264}` / ours `{"in":2,"cacheCreate":202,"cacheRead":20539,"out":180}`
- Text: ref `Steps 1–4 are done (created demo/, wrote and edited a.txt, created the notebook and inserted the code cell). Now delegating the file count to a subagent.  ` / ours `Notebook is set up. Next, a subagent will count the files in demo/.`
- Latency: ref 5644 ms / ours 14464 ms

### Ref #10 POST /v1/messages [agent] ↔ ours #10
- Request headers: `anthropic-beta`: same set, different order; `x-claude-code-agent-id`: ref `ab1c4515b07e48a48` / ours `a772e3eca1d7712f5`
- Request body (normalized): 
  - line 12: ref `     "text": "Count the number of files in the directory <WORKDIR>/demo/ (count regular files only, not subdirectories). Report just the number and list the file names."` / ours `     "text": "Count the files in <WORKDIR>/demo (non-recursive, regular files only) and report just the number and the file names."`
  - line 35: ref `opic-billing-header: cc_version=2.1.318.1eb; cc_entrypoint=cli;` / ours `opic-billing-header: cc_version=2.1.318.7a7; cc_entrypoint=cli;`
  - line 46: ref ` fine; this note is about report files.)\n\n<total_tokens>15000000 tokens left</total_tokens>",` / ours ` fine; this note is about report files.)",`
  - line 111: ref `initialized from the user's profile.\n- IMPORTANT: Avoid using this tool to run 'cat', 'head', 'tail', 'sed', 'awk', or 'echo' commands, unless explicitly instructed or after you have verified that a dedicated tool cannot accomplish your task. Instead, use the appropriate dedicated tool as this will provide a much better experience for the user.\n- Command output is di` / ours `initialized from the user's profile.\n- Command output is di`
- Tools: same 8
- Deferred tools: same 8
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×14` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":12591,"cacheRead":0,"out":129}` / ours `{"in":2,"cacheCreate":0,"cacheRead":8778,"out":103}`
- Latency: ref 14613 ms / ours 17832 ms

### Ref #11 POST /v1/messages [agent] ↔ ours #11
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 900 / ours 941
- Tools: only ref [], only ours ["CronCreate","CronDelete","CronList"]
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×7` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×29` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":880,"cacheRead":28074,"out":271}` / ours `{"in":2,"cacheCreate":12502,"cacheRead":8778,"out":38}`
- Text: ref `` / ours `The subagent is counting the files in demo/. I will continue once it reports back.`
- Latency: ref 12054 ms / ours 90496 ms

### Ref #12 POST /v1/messages [agent] ↔ ours #12
- Request headers: `anthropic-beta`: same set, different order; `x-claude-code-agent-id`: ref `ab1c4515b07e48a48` / ours `a772e3eca1d7712f5`
- Request body (normalized): 
  - line 12: ref `     "text": "Count the number of files in the directory <WORKDIR>/demo/ (count regular files only, not subdirectories). Report just the number and list the file names."` / ours `     "text": "Count the files in <WORKDIR>/demo (non-recursive, regular files only) and report just the number and the file names."`
  - line 31: ref `      "command": "find <WORKDIR>/demo/ -maxdepth 1 -type f | sort",` / ours `      "command": "find <WORKDIR>/demo -maxdepth 1 -type f",`
  - line 32: ref `escription": "List regular files in demo directory"` / ours `escription": "List regular files in demo"`
  - line 56: ref ` tool uses so they run concurrently.\n\n<total_tokens>14987278 tokens left</total_tokens>",` / ours ` tool uses so they run concurrently.\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.",`
  - line 67: ref `opic-billing-header: cc_version=2.1.318.1eb; cc_entrypoint=cli;` / ours `opic-billing-header: cc_version=2.1.318.7a7; cc_entrypoint=cli;`
  - line 78: ref ` fine; this note is about report files.)\n\n<total_tokens>15000000 tokens left</total_tokens>",` / ours ` fine; this note is about report files.)",`
  - line 143: ref `initialized from the user's profile.\n- IMPORTANT: Avoid using this tool to run 'cat', 'head', 'tail', 'sed', 'awk', or 'echo' commands, unless explicitly instructed or after you have verified that a dedicated tool cannot accomplish your task. Instead, use the appropriate dedicated tool as this will provide a much better experience for the user.\n- Command output is di` / ours `initialized from the user's profile.\n- Command output is di`
- Tools: same 8
- Deferred tools: same 8
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×21` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×14` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":1655,"cacheRead":12591,"out":148}` / ours `{"in":2,"cacheCreate":0,"cacheRead":10014,"out":11}`
- Text: ref `The find already filters to regular files, but let me confirm there are no hidden files I missed.  ` / ours `2 files: a.txt, nb.ipynb`
- Latency: ref 4798 ms / ours 15219 ms

### Ref #13 POST /v1/messages [agent] ↔ ours #14
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 946 / ours 959
- Tools: only ref [], only ours ["CronCreate","CronDelete","CronList"]
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×8` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×2` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×7` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":455,"cacheRead":28954,"out":90}` / ours `{"in":2,"cacheCreate":11575,"cacheRead":10192,"out":188}`
- Text: ref `` / ours `The subagent found 2 files in demo/ (a.txt, nb.ipynb).`
- Latency: ref 5111 ms / ours 13454 ms

### Ref #14 POST /v1/messages [agent] ↔ **missing in ours**

### Ref #15 POST /v1/messages [agent] ↔ ours #15
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1056 / ours 1000
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×5` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×10` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":32137,"cacheRead":0,"out":96}` / ours `{"in":2,"cacheCreate":228,"cacheRead":21769,"out":81}`
- Latency: ref 10104 ms / ours 7615 ms

### Ref #16 POST /v1/messages [agent] ↔ ours #16
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1088 / ours 1028
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×3` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×7` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":845,"cacheRead":32137,"out":104}` / ours `{"in":2,"cacheCreate":161,"cacheRead":21999,"out":53}`
- Latency: ref 6221 ms / ours 5610 ms

### Ref #17 POST /v1/messages [agent] ↔ ours #17
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1120 / ours 1052
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":260,"cacheRead":32982,"out":29}` / ours `{"in":2,"cacheCreate":111,"cacheRead":22162,"out":60}`
- Latency: ref 5389 ms / ours 5814 ms

### Ref #18 POST /v1/messages [agent] ↔ ours #18
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1148 / ours 1078
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":123,"cacheRead":33242,"out":53}` / ours `{"in":2,"cacheCreate":98,"cacheRead":22275,"out":82}`
- Latency: ref 4629 ms / ours 5815 ms

### Ref #19 POST /v1/messages [agent] ↔ ours #19
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1178 / ours 1105
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×9` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×8` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":111,"cacheRead":33365,"out":83}` / ours `{"in":2,"cacheCreate":147,"cacheRead":22375,"out":105}`
- Text: ref `` / ours `All steps are done: demo/a.txt now contains beta, demo/nb.ipynb has one code cell with print(1), the subagent counted 2 files, you chose to keep demo/, the one-off cron job was created, listed and del`
- Latency: ref 17773 ms / ours 6876 ms

### Ref #20 POST /v1/messages [agent] ↔ ours #20
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1209 / ours 1123
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×12` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×232` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":210,"cacheRead":33476,"out":339}` / ours `{"in":2,"cacheCreate":158,"cacheRead":22524,"out":53}`
- Text: ref `All eight steps completed, in order:  1. **Bash** — created `demo/` and wrote `demo/a.txt` with `alpha`. 2. **Read** — confirmed `demo/a.txt` contained `alpha`. 3. **Edit** — replaced `alpha` with `be` / ours ``
- Latency: ref 36803 ms / ours 6220 ms

### Ref #21 POST /v1/messages [agent] ↔ ours #21
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1226 / ours 1142
- Tools: same 17
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":538,"cacheRead":33686,"out":29}` / ours `{"in":2,"cacheCreate":182,"cacheRead":22684,"out":80}`
- Latency: ref 4828 ms / ours 6215 ms

### Ref #22 POST /v1/messages [agent] ↔ ours #22
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1254 / ours 1230
- Tools: only ref [], only ours ["EnterPlanMode","ExitPlanMode"]
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×2` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×9` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×2` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":195,"cacheRead":34224,"out":90}` / ours `{"in":2,"cacheCreate":2419,"cacheRead":22868,"out":75}`
- Text: ref `` / ours `No other agents are running. Entering plan mode.`
- Latency: ref 5949 ms / ours 7031 ms

### Ref #23 POST /v1/messages [agent] ↔ ours #23
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1346 / ours 1267
- Tools: same 19
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×6` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":37815,"cacheRead":0,"out":31}` / ours `{"in":2,"cacheCreate":1986,"cacheRead":25289,"out":158}`
- Latency: ref 5345 ms / ours 13634 ms

### Ref #24 POST /v1/messages [agent] ↔ ours #24
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1374 / ours 1289
- Tools: same 19
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta ×5` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×55` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":2597,"cacheRead":37815,"out":501}` / ours `{"in":2,"cacheCreate":207,"cacheRead":27277,"out":53}`
- Latency: ref 23183 ms / ours 6416 ms

### Ref #25 POST /v1/messages [agent] ↔ ours #26
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1405 / ours 1322
- Tools: same 19
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×2` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["caller","id","input","name","type"]` → `ping` → `content_block_delta input_json_delta ×3` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":766,"cacheRead":40412,"out":31}` / ours `{"in":2,"cacheCreate":321,"cacheRead":27486,"out":85}`
- Latency: ref 6708 ms / ours 7019 ms

### Ref #26 POST /v1/messages [summary] ↔ ours #25
- Request headers: `anthropic-beta`: only ref [] / only ours [claude-code-20250219]
- Request body (normalized): 
  - line 8: ref `     "text": "<conversation>\n# Plan: write plan.txt\n\n## Context\nUser requested a minimal one-step task: create a file 'plan.txt' in '<WORKDIR>/' containing the word 'planned'. No codebase exploration is needed — the task is a single file write.\n\n## Steps\n1. Use the Write tool to create '<WORKDIR>/plan.txt' with the content 'planned'.\n\n## Verification\n- Read back 'plan.txt' (or confirm the Write succeeded) to verify it contains 'planned'.\n\n</conversation>` / ours `     "text": "<conversation>\n# Plan: create plan.txt\n\n1. Write 'plan.txt' in the working directory with the content 'planned'.\n\nNo other files are touched.\n\n</conversation>`
- Tools: same 0
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["text","type"]` → `content_block_delta text_delta ×5` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":530,"cacheCreate":0,"cacheRead":0,"out":14}` / ours `{"in":284,"cacheCreate":0,"cacheRead":0,"out":5}`
- Text: ref `{"name":"write-plan-file"}` / ours `{"name":""}`
- Latency: ref 2978 ms / ours 10 ms

### Ref #27 POST /v1/messages [agent] ↔ ours #27
- Request headers: `anthropic-beta`: same set, different order
- Request body (normalized): 
  - line 18: ref `ending changes on the current branch\n\n<total_tokens>15000000 tokens left</total_tokens>\n\nToday's date is ` / ours `ending changes on the current branch\n\nWhile bypass permissions mode is active:\n\nYou can do much of your work through the Bash tool when it is the simpler route: read files with cat, head, or sed -n, search with grep and find, and make small, mechanical file changes with sed, heredocs, or short scripts instead of the dedicated Read, Edit, or Write tools. The choice is yours: prefer Edit or Write when a shell edit would be fragile, such as exact or multi-line replacements, or sed/awk flags that differ between GNU and BSD/macOS.\n\nToday's date is `
  - line 28: ref `     "text": "I'll run through the 8 steps in order.\n\n"` / ours `     "text": "I'll go through the steps one at a time."`
  - line 36: ref `      "description": "Create demo directory and write a.txt"` / ours `      "description": "Create demo folder with a.txt"`
  - line 56: ref `   "role": "system",` / ours `   "role": "assistant",`
  - line 57: ref `   "content": "<total_tokens>14974016 tokens left</total_tokens>"` / ours `   "content": [`
  - line 58: ref `  },` / ours `    {`
  - line 59: ref `  {` / ours `     "type": "tool_use",`
  - line 60: ref `   "role": "assistant",` / ours `     "id": "<TOOL_ID>",`
  - line 61: ref `   "content": [` / ours `     "name": "Read",`
  - line 62: ref `    {` / ours `     "input": {`
  - line 63: ref `     "type": "text",` / ours `      "file_path": "<WORKDIR>/demo/a.txt"`
  - line 64: ref `     "text": "Step 1 done. Now step 2: reading 'demo/a.txt'.\n\n"` / ours `     },`
  - line count: ref 1433 / ours 1344
- Tools: same 19
- Deferred tools: same 14
- Response status: ref 200 / ours 200
- SSE event structure: differs
  - ref: `message_start {"content":[],"id":"string","inference_geo":"string","model":"string","role":"string","stop_details":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier"]` → `content_block_start ["signature","thinking","type"]` → `content_block_delta thinking_delta` → `content_block_delta signature_delta` → `content_block_stop` → `content_block_start ["caller","id","input","name","type"]` → `content_block_delta input_json_delta ×8` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","output_tokens","output_tokens_details"]` → `message_stop`
  - ours: `message_start {"content":[],"id":"string","model":"string","role":"string","stop_details":"object","stop_reason":"object","stop_sequence":"object","type":"string"} usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","inference_geo","input_tokens","output_tokens","service_tier","speed"]` → `content_block_start ["text","type"]` → `ping` → `content_block_delta text_delta ×4` → `content_block_stop` → `message_delta delta=["stop_details","stop_reason","stop_sequence"] usage=["cache_creation","cache_creation_input_tokens","cache_read_input_tokens","input_tokens","iterations","output_tokens"]` → `message_stop`
- Final usage: ref `{"in":2,"cacheCreate":543,"cacheRead":41178,"out":83}` / ours `{"in":2,"cacheCreate":141,"cacheRead":27809,"out":47}`
- Text: ref `` / ours `ListAgents showed no other running sessions, the plan was approved, and plan.txt now contains planned.`
- Latency: ref 13387 ms / ours 7244 ms

### Ref #28 POST /v1/messages [agent] ↔ **missing in ours**

### Only in ours
- #13 POST /v1/messages?beta=true [agent · agent-summary:subagent]

## Outcome
- `nb.ipynb`: ref `{\n "cells": [],\n "metadata": {},\n "nbformat": 4,\n "nbformat_minor": 5\n}` / ours `{\n "cells": [],\n "metadata": {},\n "nbformat": 4,\n "nbformat_minor": 5\n}` (same)
- `done.txt`: ref `ok` / ours `ok` (same)
- `calm-sparking-mist.md`: ref `# Plan: write plan.txt\n\n## Context\nUser requested a minimal one-step task: create a file `plan.txt` in `/tmp/cmp/ref-` / ours missing
- `plan.txt`: ref `planned` / ours `planned` (same)
- `humming-growing-zephyr.md`: ref missing / ours `# Plan: create plan.txt\n\n1. Write `plan.txt` in the working directory with the content `planned`.\n\nNo other files ar`

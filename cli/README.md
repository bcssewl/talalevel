# talalevel

[TalaLevel](https://talalevel.com) from the command line, with a workspace's API key. The key's permissions decide what it may read, change and
send.

```sh
npx talalevel login                                  # ask an owner for a key: they open a link and say yes
npx talalevel commands move a deal                   # find a command; without words, list them all
npx talalevel help deals move                        # its options, and an example
npx talalevel deals move --deal 12 --stage 9
npx talalevel leads list --status Interested --all   # every page, one record on a line
npx talalevel api "/leads?limit=2"                   # any address
npx talalevel types > tala-types.ts                  # your statuses, fields, stages and call outcomes as TypeScript
```

- Every operation of the API is a command: `deals.move` is `deals move`. It answers JSON.
- `--try` says what a change would do and does nothing, where the operation can.
- A command that reaches a person, charges, changes the account or deletes for good asks first. `--yes` answers for you;
  an agent passes it only once its person has said yes. Stopping a batch or the AI caller asks nothing.
- A change is safe to run again with `--idempotency-key <your own word>`: it is never done twice.
- `login` shows a link and a short code. An owner of the workspace opens the link, checks the code and chooses what the key
  may do. It is then saved here, and never shown. `--name` says who is asking, `--may read|write|send` what it needs, `--env
  [file]` puts it in a project's settings file as `TALALEVEL_KEY`, and `--paste` takes a key you already have. Run by an
  agent, it may end before the owner has answered: the same command again goes on with the same request.
- `TALALEVEL_KEY` overrides the saved key; `TALALEVEL_URL` points at another address of the app.
- An agency's key works in each client that let it: `--client <id>`, or `TALALEVEL_CLIENT`, says whose a command is, and
  `talalevel clients list` has the ids. Without it, a command is for your own workspace.
- It ends with 0 when done, 1 when it failed, 2 when nobody said yes, and 3 when the app refused.

The tools an AI app has are commands too, by their own names. They answer in words, and `--json` gives the fields:

```sh
npx talalevel tools
npx talalevel help get_lead
npx talalevel search_leads --query "acme"
npx talalevel send_text --lead_id 123 --text "Hi Sam, Dan here." --yes
```

The whole documentation: https://app.talalevel.com/api/v1/llms.txt

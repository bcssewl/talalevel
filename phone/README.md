# @talalevel/phone

A salesperson's phone in your own web page, on [TalaLevel](https://talalevel.com): their microphone, the buyer's voice, and
word of each call as it rings, is answered and ends. It draws nothing, so the screen is yours. TalaLevel's own dialer runs on
the same code.

**Want the screen as well?** One line puts a finished phone in the corner of any page, with nothing to build:
[the phone in any page](https://talalevel.com/docs/phone/). This package is for a look of your own.

```sh
npm install @talalevel/phone @talalevel/sdk
npx talalevel login --env .env   # an owner opens a link and says yes; the key goes into .env as TALALEVEL_KEY
```

Your page never sees your key. Your server asks for a token, and the page opens the phone with it:

```ts
// your server: POST /phone-token
import { TalaLevel } from "@talalevel/sdk";

const tala = new TalaLevel(); // reads TALALEVEL_KEY

export async function POST(request: Request) {
  const person = await whoIsSignedIn(request); // your own sign-in: whoever has a token answers as that person
  const { token } = await tala.calls.phone_token({ user_id: person.talalevel_id });
  return new Response(token);
}
```

```ts
// your page
import { createPhone } from "@talalevel/phone";

const phone = createPhone({ token: async () => (await fetch("/phone-token", { method: "POST" })).text() });

phone.on("status", (status, message) => show(status, message));
phone.on("ringing", (call) => show("Ringing", call.number));
phone.on("answered", (call) => show("Talking", call.number));
phone.on("ended", (call) => show("Ended", call.id));
phone.on("incoming", (call) => show("Calling you", call.name ?? call.number));

button.onclick = () => phone.open();
```

To call somebody, your server starts it and the phone in the page is the salesperson's end of it. `calls.start` and dial
sessions are in the [reference](https://talalevel.com/docs/api/).

## What to know

- **`open()`** goes on a click: a browser asks for the microphone, and lets a page make a sound, only then. It throws a
  `PhoneError` whose `code` is `blocked`, `missing`, `failed` or `unsupported`.
- **The token** is asked for at every reconnect, so make a new one each time.
- **Somebody calling in** waits for `phone.answer()`.
- **Status** is `connecting`, `ready`, `reconnecting`, `elsewhere` (another tab of this browser has the phone) or `closed`.
  It comes back by itself, and a call that is up goes on while it does.
- **One phone a person**: with TalaLevel open as well, both ring. Close one.
- **Also**: `mute(true)`, `devices()`, `setMicrophone(id, label)`, `setSpeaker(id, label)`, `level()` for a meter,
  `sound()` for the line's packet counters, `calls`, `close()`.
- The page has to be on https, or on localhost: a browser gives no microphone to any other.

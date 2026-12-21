// Runs JavaScript in the app's page on the emulator (debug builds only), for testing.
// First forward the WebView's devtools socket (see README, "Testing on the emulator"), then:
//   node tools/eval.mjs "location.href"
//   node tools/eval.mjs "window.tmsApp.games.offline()"      (promises are awaited)
// Calls count as a user's tap (userGesture), so things like requestFullscreen() work.
// DEVTOOLS_PORT picks another port (the desktop app's while the emulator has 9333).
const [expression] = process.argv.slice(2);
const pages = await (await fetch(`http://127.0.0.1:${process.env.DEVTOOLS_PORT ?? 9333}/json`)).json();
const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
ws.onopen = () =>
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }));
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== 1) return;
  const { result, exceptionDetails } = message.result;
  console.log(exceptionDetails ? `Error: ${exceptionDetails.exception?.description ?? exceptionDetails.text}` : JSON.stringify(result.value, null, 1));
  ws.close();
};

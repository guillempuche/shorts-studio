// Asks macOS whether the Mac's owner is there (Touch ID, a paired Apple Watch or the login
// password) and prints one line. macOS names the program that asks, so the release binary carries
// this one, built as `shorts-studio` (scripts/build-binary.ts). Its lines are the same as
// ASK_SCRIPT's in src/infra/owner-prompt.ts, which reads them.
//   shorts-studio check  prints "can", or "cannot <code>"; shows nothing
//   shorts-studio ask <server's process number> <words>  prints "yes", or "no <code>"
import Foundation
import LocalAuthentication

/// A little longer than the server waits, so the server's own limit comes first.
let deadline = Date().addingTimeInterval(125)

func finish(_ line: String) -> Never {
	print(line)
	exit(0)
}

func code(_ error: Error?) -> Int { (error as NSError?)?.code ?? 0 }

let arguments = Array(CommandLine.arguments.dropFirst())
let context = LAContext()
// Never an earlier touch or unlock: each prompt is a new check.
context.touchIDAuthenticationAllowableReuseDuration = 0

if arguments == ["check"] {
	var why: NSError?
	let can = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &why)
	finish(can ? "can" : "cannot \(code(why))")
}
guard arguments.count == 3, arguments[0] == "ask", let server = pid_t(arguments[1]) else { exit(2) }

// The prompt goes away with the server that asked, even one killed before this line.
func serverIsGone() -> Bool { getppid() != server }
if serverIsGone() { exit(3) }
let watch = DispatchSource.makeTimerSource(queue: .global())
watch.schedule(deadline: .now(), repeating: 0.25)
watch.setEventHandler {
	if serverIsGone() || Date() > deadline {
		context.invalidate()
		exit(3)
	}
}
watch.resume()

context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: arguments[2]) { yes, error in
	finish(yes ? "yes" : "no \(code(error))")
}
dispatchMain()

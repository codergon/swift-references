# Swift References

Minimal VS Code extension that enables Cmd+Click / Go to Definition for common Swift declarations.

## MVP Behavior

When the cursor is on a Swift symbol, the extension searches workspace `.swift` files for declarations like:

```swift
struct ProfileView: View {}
class UserStore {}
enum Route {}
protocol AuthService {}
actor DataLoader {}
func makeProfileView() {}
let appName = "Demo"
var isEnabled = true
typealias UserID = String
```

If a declaration is found, VS Code shows the Cmd+Hover underline and Cmd+Click jumps to it.

## Run Locally

1. Run `npm install`.
2. Run `npm run compile`.
3. Open this folder in VS Code.
4. Press `F5` to launch an Extension Development Host.
5. Open a Swift project in that host and try Cmd+Click on Swift symbols.

This is intentionally text-based and lightweight. For full Swift semantic accuracy, the next step is integrating SourceKit-LSP.

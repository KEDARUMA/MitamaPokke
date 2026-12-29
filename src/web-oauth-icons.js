import cloudflare from "../assets/oauth-icons/cloudflare.svg";
import google from "../assets/oauth-icons/google.svg";
import googleWorkspace from "../assets/oauth-icons/google-workspace.svg";
import github from "../assets/oauth-icons/github.svg";
import microsoft from "../assets/oauth-icons/microsoft.png";
import facebook from "../assets/oauth-icons/facebook.svg";
import linkedin from "../assets/oauth-icons/linkedin.svg";
import okta from "../assets/oauth-icons/okta.svg";
import onelogin from "../assets/oauth-icons/onelogin.svg";

// OAuth画面用のロゴ。出典はSVG Logos、Microsoft Learn、Wikimedia Commons。
export const webOAuthIcons = new Map([
  ["/oauth-icons/cloudflare", [cloudflare, "image/svg+xml"]],
  ["/oauth-icons/google", [google, "image/svg+xml"]],
  ["/oauth-icons/google-workspace", [googleWorkspace, "image/svg+xml"]],
  ["/oauth-icons/github", [github, "image/svg+xml"]],
  ["/oauth-icons/microsoft", [microsoft, "image/png"]],
  ["/oauth-icons/facebook", [facebook, "image/svg+xml"]],
  ["/oauth-icons/linkedin", [linkedin, "image/svg+xml"]],
  ["/oauth-icons/okta", [okta, "image/svg+xml"]],
  ["/oauth-icons/onelogin", [onelogin, "image/svg+xml"]],
]);

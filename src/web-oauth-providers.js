// Cloudflare AccessのIdP種別と、MitamaPokkeで使うログイン経路を対応させる。
export const webOAuthProviders = [
  { key: "google", type: "google", label: "Google" },
  { key: "google-workspace", type: "google-apps", label: "Google Workspace" },
  { key: "github", type: "github", label: "GitHub" },
  { key: "microsoft", type: "azureAD", label: "Microsoft Entra ID" },
  { key: "facebook", type: "facebook", label: "Facebook" },
  { key: "linkedin", type: "linkedin", label: "LinkedIn" },
  { key: "okta", type: "okta", label: "Okta" },
  { key: "onelogin", type: "onelogin", label: "OneLogin" },
];

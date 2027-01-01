export const loginMessage = (host: string, address: string, issuedAt: string) =>
  `VoiceVault sign-in\nSite: ${host}\nAddress: ${address}\nIssued at: ${issuedAt}\n\nSigning this costs no gas and moves no funds.`;

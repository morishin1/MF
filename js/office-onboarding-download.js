export async function downloadOnboardingForm(key, name) {
  const token = await window.API.getToken();
  if (!token) throw new Error("再度ログインしてください。");

  const response = await fetch("/api/office/contract-register?onboardingForm=" + encodeURIComponent(key), {
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.hint || "書式を取得できませんでした。");
  }
  if (!response.headers.get("Content-Type")?.startsWith("application/pdf")) {
    throw new Error("書式PDFを取得できませんでした。");
  }

  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name + ".pdf";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

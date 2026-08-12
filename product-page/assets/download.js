const toast = document.querySelector("#toast");

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 2600);
}

function decodeBase64(base64) {
  const clean = base64.replace(/\s/g, "");
  const chunkSize = 1024 * 512;
  const chunks = [];
  for (let offset = 0; offset < clean.length; offset += chunkSize) {
    const binary = atob(clean.slice(offset, offset + chunkSize));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    chunks.push(bytes);
  }
  return new Blob(chunks, { type: "application/zip" });
}

async function downloadExtension(button) {
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "正在准备…";
  showToast("正在准备插件包…");

  try {
    const response = await fetch("./assets/tab-gardener.b64.txt");
    if (!response.ok) throw new Error("下载文件不存在");
    const blob = decodeBase64(await response.text());
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "tab-gardener-v0.2.0.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("下载完成，解压后按页面步骤安装");
  } catch {
    showToast("下载没有成功，请刷新页面再试一次");
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

document.querySelectorAll("[data-download]").forEach((button) => {
  button.addEventListener("click", () => downloadExtension(button));
});

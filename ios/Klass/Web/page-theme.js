// 扩展自带页面（教辅、课件提取、保存页）跟随回放外观里的明暗和主题色设置。
(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  let theme = "auto";
  let enabled = true;

  function apply() {
    const dark = enabled && (theme === "dark" || (theme === "auto" && media.matches));
    root.dataset.theme = enabled ? (dark ? "dark" : "light") : (media.matches ? "dark" : "light");
  }

  function read(values) {
    if (typeof values["viewing.theme"] === "string" && ["auto", "light", "dark"].includes(values["viewing.theme"])) theme = values["viewing.theme"];
    if (typeof values["viewing.enabled"] === "boolean") enabled = values["viewing.enabled"];
    const color = values["viewing.color"];
    if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) root.style.setProperty("--accent", color);
    apply();
  }

  apply();
  chrome.storage?.local.get(["viewing.theme", "viewing.color", "viewing.enabled"]).then(read, () => {});
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    read(Object.fromEntries(Object.entries(changes).map(([key, { newValue }]) => [key, newValue])));
  });
  media.addEventListener("change", apply);
})();

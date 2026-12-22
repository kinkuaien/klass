(() => {
  const heading = [...document.querySelectorAll("main.study > section > h2")]
    .find(node => node.textContent.trim() === "课后练习");
  if (!heading) return;

  const section = heading.parentElement;
  const rows = [...section.querySelectorAll(":scope > article")].flatMap(card => {
    const question = card.querySelector(":scope > h3");
    const answer = card.querySelector(":scope > details");
    return question && answer ? [{ card, question, answer }] : [];
  });
  if (!rows.length) return;

  const signatures = rows.map(({ question, answer }) =>
    [question.textContent, ...[...answer.querySelectorAll(":scope > p")].map(p => p.textContent)]
  );
  const ratings = { mastered: "已掌握", review: "待复习" };
  let storageFailed = false;

  function identities(signatures) {
    const prompts = signatures.map(([heading]) => heading.replace(/^\d+\.\s+/, "").trim());
    const counts = new Map();
    const occurrences = new Map();
    for (const prompt of prompts) counts.set(prompt, (counts.get(prompt) || 0) + 1);
    return signatures.map(([, ...paragraphs], index) => {
      const prompt = prompts[index];
      const solution = JSON.stringify(paragraphs);
      const parts = [location.pathname, prompt];
      if (counts.get(prompt) > 1) {
        const duplicate = JSON.stringify([prompt, solution]);
        const occurrence = occurrences.get(duplicate) || 0;
        occurrences.set(duplicate, occurrence + 1);
        parts.push(solution, occurrence);
      }
      return { key: "klass-practice-v2:" + JSON.stringify(parts), solution };
    });
  }

  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch (error) {
      if (error.name !== "SyntaxError") storageFailed = true;
      return null;
    }
  }

  const legacy = new Map();
  const previous = read("klass-practice:" + location.pathname);
  if (previous && Array.isArray(previous.rows) && typeof previous.revision === "string") {
    try {
      const oldSignatures = JSON.parse(previous.revision);
      if (Array.isArray(oldSignatures) && oldSignatures.every(parts =>
        Array.isArray(parts) && typeof parts[0] === "string")) {
        identities(oldSignatures).forEach(({ key, solution }, index) => {
          legacy.set(key, { ...previous.rows[index], solution });
        });
      }
    } catch { /* Ignore an incomplete legacy record. */ }
  }
  const questions = identities(signatures);
  function savedProgress({ key, solution }) {
    const entry = read(key) ?? legacy.get(key);
    return {
      text: typeof entry?.text === "string" ? entry.text.slice(0, 4000) : "",
      rating: typeof entry?.rating === "string" && Object.hasOwn(ratings, entry.rating) ? entry.rating : "",
      solution: typeof entry?.solution === "string" ? entry.solution : solution,
    };
  }
  const progress = questions.map(savedProgress);
  function currentRating(index) {
    return progress[index].solution === questions[index].solution ? progress[index].rating : "";
  }

  function element(tag, contents, className) {
    const node = document.createElement(tag);
    if (contents) node.textContent = contents;
    if (className) node.className = className;
    return node;
  }

  const tools = element("div", "", "practice-tools");
  const summary = element("p");
  summary.setAttribute("role", "status");
  const filterLabel = element("label", "筛选题目");
  const filter = element("select");
  for (const [value, label] of [["all", "全部题目"], ["review", "待复习"]]) {
    const option = element("option", label);
    option.value = value;
    filter.append(option);
  }
  filterLabel.append(filter);
  tools.append(summary, filterLabel);
  heading.after(tools);
  const noReview = element("p", "还没有标为待复习的题。", "practice-empty");
  tools.after(noReview);
  const notice = element("p", "当前浏览器无法保存练习进度，关闭页面后会丢失。", "practice-empty");
  notice.setAttribute("role", "status");
  noReview.after(notice);

  function save(index, change) {
    const question = questions[index];
    const latest = storageFailed ? progress[index] : savedProgress(question);
    const entry = { ...latest, ...change };
    if (Object.hasOwn(change, "rating")) entry.solution = question.solution;
    progress[index] = entry;
    try {
      localStorage.setItem(question.key, JSON.stringify(entry));
    } catch {
      storageFailed = true;
    }
    notice.hidden = !storageFailed;
  }

  function render() {
    let rated = 0;
    let review = 0;
    rows.forEach(({ card }, index) => {
      const rating = currentRating(index);
      if (rating) rated++;
      if (rating === "review") review++;
      card.hidden = filter.value === "review" && rating !== "review";
    });
    summary.textContent = "已自评 " + rated + " / " + rows.length + " · 待复习 " + review;
    noReview.hidden = filter.value !== "review" || review !== 0;
    notice.hidden = !storageFailed;
  }

  rows.forEach(({ card, question, answer }, index) => {
    const draft = element("label", "作答草稿", "practice-draft");
    const textarea = element("textarea");
    textarea.setAttribute("aria-label", "第 " + (index + 1) + " 题作答草稿");
    textarea.rows = 2;
    textarea.maxLength = 4000;
    textarea.value = progress[index].text;
    textarea.addEventListener("input", () => save(index, { text: textarea.value }));
    draft.append(textarea);
    question.after(draft);
    const revised = element("p", "答案或解析已更新，请重新自评。", "practice-empty");
    draft.after(revised);

    const choices = element("div", "", "practice-ratings");
    for (const [rating, label] of Object.entries(ratings)) {
      const button = element("button", label);
      button.type = "button";
      button.dataset.rating = rating;
      choices.append(button);
      button.addEventListener("click", () => {
        save(index, { rating: currentRating(index) === rating ? "" : rating });
        updateRating();
        render();
        if (card.hidden) filter.focus();
      });
    }
    const footer = answer.querySelector(":scope > footer");
    answer.insertBefore(choices, footer);

    function updateRating() {
      revised.hidden = progress[index].solution === questions[index].solution ||
        !(progress[index].text || progress[index].rating);
      for (const button of choices.children) {
        button.setAttribute("aria-pressed", String(button.dataset.rating === currentRating(index)));
      }
    }
    window.addEventListener("storage", event => {
      if (event.key !== questions[index].key && event.key !== null) return;
      if (event.key === null) legacy.clear();
      progress[index] = savedProgress(questions[index]);
      textarea.value = progress[index].text;
      updateRating();
      render();
    });
    updateRating();
  });

  filter.addEventListener("change", render);
  render();
})();

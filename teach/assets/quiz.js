// quiz.js — progressive enhancement for [data-quiz] blocks.
// Markup: a .quiz-q, buttons .quiz-option[data-correct][data-explain],
// and an empty .quiz-feedback. Works without JS (answers stay hidden), so
// every lesson remains readable and printable if this file fails to load.

for (const quiz of document.querySelectorAll("[data-quiz]")) {
  const options = Array.from(quiz.querySelectorAll(".quiz-option"))
  const feedback = quiz.querySelector(".quiz-feedback")
  let solved = false

  for (const option of options) {
    option.setAttribute("aria-pressed", "false")
    option.addEventListener("click", () => {
      if (solved) return
      const correct = option.dataset.correct === "true"

      if (correct) {
        solved = true
        option.classList.add("is-correct")
        option.setAttribute("aria-pressed", "true")
        for (const other of options) other.disabled = true
        if (feedback) {
          feedback.hidden = false
          feedback.className = "quiz-feedback is-correct"
          feedback.textContent = option.dataset.explain || "Benar."
        }
      } else {
        option.classList.add("is-wrong")
        option.disabled = true
        if (feedback) {
          feedback.hidden = false
          feedback.className = "quiz-feedback is-wrong"
          feedback.textContent = "Belum tepat. Coba opsi lain."
        }
      }
    })
  }
}

import { describe, expect, test } from "bun:test"
import { splitSentences, stripMarkdown } from "./speech"

describe("stripMarkdown", () => {
  test("removes code fences and inline code", () => {
    expect(stripMarkdown("Mira:\n```ts\nconst a = 1\n```\ny usa `npm test`.")).toBe("Mira: y usa npm test.")
  })

  test("keeps link text and drops the url", () => {
    expect(stripMarkdown("Ver [documentación](https://example.com) ahora.")).toBe(
      "Ver documentación ahora.",
    )
  })
})

describe("splitSentences", () => {
  test("splits at sentence boundaries", () => {
    expect(splitSentences("Primera frase. Segunda frase. Tercera.", 20)).toEqual([
      "Primera frase.",
      "Segunda frase.",
      "Tercera.",
    ])
  })

  test("merges short sentences under the limit", () => {
    expect(splitSentences("Sí. Vale.", 220)).toEqual(["Sí. Vale."])
  })

  test("breaks long text without punctuation", () => {
    const chunks = splitSentences("palabra ".repeat(80), 100)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true)
  })

  test("returns nothing for empty input", () => {
    expect(splitSentences("   ")).toEqual([])
  })
})

import { expect, test } from "bun:test"
import { sheetColumns, validColumns } from "../src/datasets/index.ts"
import { validate } from "../src/fields/index.ts"
import type { ContentType, Entry, Identity } from "../src/web/api.ts"
import { changeCell, fromEntry, newRow, pasteRows, patch, visibleRows } from "../src/web/datasets/model.ts"

const books = {
  name: "book",
  fields: [
    {
      key: "genre",
      type: "select",
      label: "Shelf",
      options: [
        { label: "History", value: "history" },
        { label: "Art", value: "art" },
      ],
    },
    { key: "price", type: "number", label: "Price" },
    { key: "featured", type: "boolean", label: "Featured" },
    { key: "cover", type: "media", label: "Cover" },
    { key: "chapters", type: "list", label: "Chapters" },
  ],
} as ContentType
const fields = sheetColumns(books.fields)
const me = { id: "writer", role: "author" } as Identity
const view = { source: "book", columns: ["genre", "price"], sort: "price", filters: ["genre"] }

test("a page stores only a bounded dataset selection, never arbitrary rows", () => {
  const valid = (value: unknown) =>
    validate([{ key: "catalog", type: "dataset", label: "Catalog" }], { catalog: value }).valid
  expect(valid(view)).toBe(true)
  expect(valid(null)).toBe(true)
  for (const bad of [
    { source: "../keys" },
    { filters: ["cover"] },
    { columns: ["genre", "genre"] },
    { sort: "title" },
    { descending: 1 },
    { layout: "html" },
    { rows: [{}] },
  ]) {
    expect(valid({ ...view, ...bad })).toBe(false)
  }
  expect(validColumns(view, books.fields)).toBe(true)
  expect(validColumns({ ...view, columns: ["genre", "price", "chapters"] }, books.fields)).toBe(false)
  expect(validColumns({ ...view, columns: ["genre", "price", "cover"], filters: ["cover"] }, books.fields)).toBe(false)
})

test("paste grows a sheet, uses choice labels and refuses partial or unauthorized rectangles", () => {
  const row = newRow(books)
  const paste = (text: string) => pasteRows(text, row, 0, [row], fields, books, me)
  const rows = paste("Two\tHistory\t10.5\tYes\r\nThree\tart\t3\tNo\r\n")
  expect(rows.map(patch)).toEqual([
    { title: "Two", data: { genre: "history", price: "10.5", featured: true } },
    { title: "Three", data: { genre: "art", price: "3", featured: false } },
  ])
  expect(() => paste("Two\tHistory\t10.5\nThree\tunknown")).toThrow("choice")
  expect(() => paste("Two\tHistory\tbad")).toThrow("number")
  expect(() => paste("Two\tHistory\t10.5\tNo\t\textra")).toThrow("columns")
  const live = fromEntry({ id: "live", title: "Live", authorId: me.id, status: "published", data: {} } as Entry)
  expect(() => pasteRows("One\nTwo", row, 0, [row, live], fields, books, me)).toThrow("read-only")
  expect(paste('"A ""quoted"" title\ncontinued"\tArt')[0].title).toBe('A "quoted" title\ncontinued')
  expect(row.title).toBe("")
})

test("search, exact filters and numeric sort combine without changing records or sending unrelated fields", () => {
  const row = newRow(books)
  const rows = pasteRows(
    "Oak\tArt\t10.5\tYes\nOak 2\tArt\t10.25\tYes\nBeech\tArt\t1\tYes\nOak 3\tHistory\t2\tYes\nOak 4\tArt\t1\tNo",
    row,
    0,
    [row],
    fields,
    books,
    me,
  )
  const result = visibleRows(
    rows,
    fields,
    " OAK ",
    { genre: "Art", featured: "Yes" },
    { key: "price", descending: false },
  )
  expect(result.map(r => r.title)).toEqual(["Oak 2", "Oak"])
  expect(rows[0].title).toBe("Oak")
  const saved = fromEntry({
    ...rows[0],
    status: "draft",
    slug: "oak",
    contentTypeId: "book",
    locale: "en",
    authorId: me.id,
    sortOrder: 0,
    publishedAt: null,
    scheduledAt: null,
    createdAt: "",
    updatedAt: "",
    deletedAt: null,
    data: { ...rows[0].data, chapters: [{ label: "One" }] },
  })
  expect(patch(saved)).toBeNull()
  expect(patch(changeCell(saved, fields[2], "12"))).toEqual({ data: { price: "12" } })
})

import { expect, test } from "bun:test"
import { parseHTML } from "linkedom"
import { sheetColumns, validColumns } from "../src/datasets/index.ts"
import { datasetElement } from "../src/datasets/view.ts"
import { validate } from "../src/fields/index.ts"
import type { ContentType, Entry, Identity } from "../src/web/api.ts"
import {
  changeCell,
  deleteRows,
  fillRows,
  fromEntry,
  newRow,
  pasteRows,
  patch,
  visibleRows,
} from "../src/web/datasets/model.ts"
import { defaultView } from "../src/web/datasets/options.tsx"
import { destinations } from "../src/web/datasets/places.tsx"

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

const bookRow = (id: string, status = "draft") =>
  fromEntry({
    id,
    title: id,
    status,
    authorId: me.id,
    data: { price: 10, featured: true, chapters: ["One"] },
    contentTypeId: "book",
    slug: id,
    locale: "en",
    sortOrder: 0,
    publishedAt: null,
    scheduledAt: null,
    createdAt: "",
    updatedAt: "",
    deletedAt: null,
  })

test("bulk editing changes only selected fields, retaining previous edits and respecting row access", () => {
  const rows = [bookRow("one"), bookRow("two", "published"), newRow(books)]
  const ids = [rows[2].id, "one"]
  const prices = fillRows(rows, ids, me, fields[2], "12")
  const result = fillRows(prices, ids, me, fields[3], false)
  expect(patch(result[0])).toEqual({ data: { price: "12", featured: false } })
  expect(result[0].data.chapters).toEqual(["One"])
  expect(result[1]).toBe(rows[1])
  expect(result[2].data).toEqual({ price: "12", featured: false })
  expect(patch(rows[0])).toBeNull()
  expect(() => fillRows(rows, ["one", "two"], me, fields[2], "4")).toThrow("read-only")
  const edited = fillRows(result, ["one", "two"], { ...me, role: "editor" }, fields[2], "")
  expect(patch(edited[1])).toEqual({ data: { price: "" } })
})

test("bulk delete discards local rows, sends saved ids in batches and keeps refused rows", async () => {
  const local = newRow(books)
  const rows = [local, ...Array.from({ length: 201 }, (_, i) => bookRow(String(i)))]
  const sizes: number[] = []
  const result = await deleteRows(
    rows,
    () => {},
    async ids => {
      sizes.push(ids.length)
      expect(ids).not.toContain(local.id)
      return ids.map(id => (id === "13" ? { id, ok: false, error: "In use" } : { id, ok: true })).reverse()
    },
  )
  expect(sizes).toEqual([200, 1])
  expect(result.removed.size).toBe(201)
  expect(rows.filter(row => !result.removed.has(row.id)).map(row => row.id)).toEqual(["13"])
  expect(result.errors).toEqual(["13: In use"])
})

test("a failed request leaves unconfirmed rows in the sheet", async () => {
  const local = newRow(books)
  const result = await deleteRows(
    [local, bookRow("keep")],
    () => {},
    async () => {
      throw new Error("Offline")
    },
  )
  expect([...result.removed]).toEqual([local.id])
  expect(result.errors).toEqual(["Offline"])
})

test("new catalog views include late cover and gallery fields, without exposing media ids as filters", () => {
  const catalog: ContentType = {
    ...books,
    fields: [...books.fields, { type: "gallery", key: "photos", label: "Photos" }],
  }
  const view = defaultView(catalog)
  expect(view.layout).toBe("cards")
  expect(view.columns).toEqual(["cover", "photos", "genre", "price", "featured"])
  expect(validColumns({ ...view, filters: ["photos"] }, catalog.fields)).toBe(false)
  const { document } = parseHTML("<!doctype html><html></html>")
  const section = datasetElement(
    document,
    view,
    catalog.fields,
    [
      {
        id: "a",
        title: "Oak",
        data: {
          cover: { url: "/cover.png", alt: "Oak" },
          photos: [{ url: "/1.jpg" }, { url: "/2.jpg" }, { url: "javascript:void(0)" }],
        },
      },
    ],
    "Books",
  )
  expect(Array.from(section.querySelectorAll("img"), image => image.getAttribute("src"))).toEqual([
    "/cover.png",
    "/1.jpg",
    "/2.jpg",
  ])
  expect(section.querySelector("img")?.alt).toBe("Oak")
  expect(section.querySelector('option[value="photos"]')).toBeNull()
})

test("a spreadsheet links to its own fixed sections and offers editable dataset fields", () => {
  const page: ContentType = {
    ...books,
    kind: "single",
    name: "catalog",
    label: "Catalog",
    fields: [{ type: "dataset", key: "featured", label: "Featured books" }],
  }
  const pages = {
    catalog: {
      sections: [
        {
          id: "shelf",
          label: "Book catalog",
          selector: ".catalog",
          fields: [],
          collection: { type: "book", label: "Books" },
        },
        { id: "more", label: "More to read", selector: ".more", fields: ["featured"] },
      ],
    },
  }
  expect(destinations([page], pages, "book")).toEqual([
    { page, section: "shelf", label: "Book catalog" },
    { page, section: "more", label: "More to read", field: "featured" },
  ])
  expect(destinations([page], pages, "author").map(p => p.section)).toEqual(["more"])
})

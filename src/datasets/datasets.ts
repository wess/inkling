import { bindDataset } from "./bind.ts"

for (const root of document.querySelectorAll<HTMLElement>(".inkdataset")) bindDataset(root)

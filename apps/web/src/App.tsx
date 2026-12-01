import { useState } from "react";
import { PriceCheckPage } from "./PriceCheck.tsx";
import { StashPage } from "./Stash.tsx";

type Page = "price" | "stash";

function initialPage(): Page {
  try {
    return (localStorage.getItem("poe2.page") as Page) || "price";
  } catch {
    return "price";
  }
}

export function App() {
  const [page, setPage] = useState<Page>(initialPage);
  const go = (p: Page) => {
    setPage(p);
    try {
      localStorage.setItem("poe2.page", p);
    } catch {
      /* ignore */
    }
  };
  return (
    <>
      <nav className="top">
        <span className="brand">PoE 2 tools</span>
        <button type="button" className={page === "price" ? "tab active" : "tab"} onClick={() => go("price")}>
          Price check
        </button>
        <button type="button" className={page === "stash" ? "tab active" : "tab"} onClick={() => go("stash")}>
          Stash
        </button>
      </nav>
      {page === "price" ? <PriceCheckPage /> : <StashPage />}
    </>
  );
}

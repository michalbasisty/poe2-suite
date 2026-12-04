import { useState } from "react";
import { PriceCheckPage } from "./PriceCheck.tsx";
import { StashPage } from "./Stash.tsx";

type Page = "price" | "stash";

/** #stash opens the stash page, so the planner can link straight to it. */
function initialPage(): Page {
  if (location.hash === "#stash") return "stash";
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
    history.replaceState(null, "", p === "stash" ? "#stash" : location.pathname);
  };
  return (
    <>
      <nav className="top">
        <a className="brand" href="/">
          PoE 2 tools
        </a>
        <button type="button" className={page === "price" ? "tab active" : "tab"} onClick={() => go("price")}>
          Price check
        </button>
        <button type="button" className={page === "stash" ? "tab active" : "tab"} onClick={() => go("stash")}>
          Stash
        </button>
        <a className="tab" href="/planner/">
          Planner
        </a>
        <a className="tab" href="/craft/">
          Craft
        </a>
        <a className="tab" href="/wiki">
          Wiki
        </a>
      </nav>
      {page === "price" ? <PriceCheckPage /> : <StashPage />}
    </>
  );
}

import { PriceCheckPage } from "./PriceCheck.tsx";

export function App() {
  return (
    <>
      <nav className="top">
        <a className="brand" href="/">
          PoE 2 tools
        </a>
        <span className="tab active">Price check</span>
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
      <PriceCheckPage />
    </>
  );
}

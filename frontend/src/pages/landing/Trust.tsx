import { trust } from "./content";

export function Trust() {
  return (
    <section className="trust" aria-labelledby="trust-title">
      <div className="wrap">
        <div className="trust-head">
          <span className="eyebrow">Как мы работаем</span>
          <h2 id="trust-title">Три правила, которые вас защищают</h2>
        </div>
        <p className="trust-lede">
          Ничего не держится на памяти сотрудника: время, доступ к карте и любое
          изменение фиксируются.
        </p>
        <ol className="trust-grid">
          {trust.map((item) => (
            <li className="trust-item" key={item.title}>
              <span className="trust-index t-mono">{item.index}</span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

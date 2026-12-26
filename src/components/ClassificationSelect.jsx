import { CLASSIFICATIONS, CLASSIFICATION_CONFIG } from "../constants";
import { solidChipStyle } from "../themeColors";
import { t } from "../labels";

// A/B/C selector for the LeadDrawer, with a Limpar (clear) action. Clicking the
// active option also clears it. `value` is "A" | "B" | "C" | "".
export default function ClassificationSelect({ value, onChange }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      {CLASSIFICATIONS.map((k) => {
        const c = CLASSIFICATION_CONFIG[k];
        const active = value === k;
        return (
          <button key={k} onClick={() => onChange(active ? "" : k)} style={{
            padding: "7px 12px", borderRadius: 20, fontSize: 12, fontWeight: 600,
            cursor: "pointer",
            ...(active
              ? { ...solidChipStyle(c), border: `1.5px solid ${c.dot}` }
              : { border: "1.5px solid var(--border, #E5E5E5)", background: "var(--surface-2, white)", color: "var(--text-muted, #555)" }),
          }}>{c.emoji} {t("cls_" + k)}</button>
        );
      })}
      {value && (
        <button onClick={() => onChange("")} style={{
          padding: "7px 12px", borderRadius: 20, fontSize: 12, fontWeight: 500,
          border: "1.5px solid var(--border, #E5E5E5)", background: "var(--surface-2, white)", color: "var(--text-muted, #888)", cursor: "pointer",
        }}>{t("cls_clear")}</button>
      )}
    </div>
  );
}

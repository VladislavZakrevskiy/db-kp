import { Alert } from "@gravity-ui/uikit";

export function Notice({
  error,
  note,
  loading,
}: {
  error?: string;
  note?: string;
  loading?: boolean;
}) {
  return (
    <>
      {error && (
        <div role="alert">
          <Alert theme="danger" view="outlined" message={error} />
        </div>
      )}
      {(note || loading) && (
        <div role="status">
          <Alert
            theme={loading ? "info" : "success"}
            view="outlined"
            message={loading ? "Загрузка…" : note}
          />
        </div>
      )}
    </>
  );
}

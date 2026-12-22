import { Alert, Button } from "@gravity-ui/uikit";
import { useUnit } from "effector-react";
import { $sessionExpired, sessionExpiredDismissed } from "../shared/lib";

export function SessionAlert() {
  const expired = useUnit($sessionExpired);
  if (!expired) return null;

  return (
    <div className="wrap" role="alert" style={{ paddingTop: 12 }}>
      <Alert
        theme="warning"
        view="outlined"
        title="Сессия истекла"
        message="Сервер отклонил сохранённую сессию. Войдите заново, чтобы продолжить работу."
        actions={
          <Button
            view="outlined"
            size="s"
            onClick={() => sessionExpiredDismissed()}
          >
            Понятно
          </Button>
        }
      />
    </div>
  );
}

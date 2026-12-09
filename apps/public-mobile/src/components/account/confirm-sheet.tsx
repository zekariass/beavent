import { Banner, BottomSheet, Button, Text, useApp } from "@beavent/native";

/**
 * A confirmation sheet for an account action that cannot be undone from the app (signing a device out): what will
 * happen in plain words, the action first, "Cancel" second, and an error in the sheet when it did not work.
 */
export function ConfirmSheet({
  visible,
  title,
  body,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useApp();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={t("account.devices.cancel")}
      footer={
        <>
          <Button
            block
            variant="destructive"
            loading={busy}
            label={confirmLabel}
            onPress={onConfirm}
          />
          <Button
            block
            variant="secondary"
            disabled={busy}
            label={t("account.devices.cancel")}
            onPress={onClose}
          />
        </>
      }
    >
      <Text role="body" tone="muted">
        {body}
      </Text>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </BottomSheet>
  );
}

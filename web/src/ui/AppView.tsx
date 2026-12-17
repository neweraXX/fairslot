import { Layout } from "./Layout";
import { AppRoutes } from "../screens/AppRoutes";
import { StatusRegion } from "../components/StatusRegion";
import { WalletDialog } from "../components/WalletDialog";
import type { useAppController } from "../hooks/useAppController";

type AppModel = ReturnType<typeof useAppController>;

export function AppView({ model }: { model: AppModel }) {
  const routeProps = buildRouteProps(model);
  const content = (
    <Layout
      demoWallet={model.walletState.wallet?.kind === "demo"}
      exportedKey={model.exportedKey}
      onExport={() => model.setExportedKey(model.exportDemoWalletKey())}
    >
      <main className="layout"><AppRoutes {...routeProps} /></main>
      <StatusRegion flow={model.booking.flow} bookingOwner={model.walletState.wallet?.address}
        bookingSlot={model.booking.selected ?? model.currentSlot} />
      <WalletDialog
        open={model.dialog.open}
        onOpenChange={model.dialog.setOpen}
        opener={model.dialog.opener}
        accepted={model.dialog.accepted}
        room={model.booking.selected?.room ?? "this time"}
        wallets={model.walletState.wallets}
        emailAvailable={model.walletState.emailAvailable}
        emailState={model.walletState.emailState}
        onEmailPrepare={model.walletState.prepareEmail}
        connect={model.connect}
      />
    </Layout>
  );
  const Runtime = model.walletState.privyModule?.PrivyRuntime;
  return <>{content}{Runtime && <Runtime onReady={model.walletState.onPrivyReady}
    onError={model.walletState.handlePrivyError}>{null}</Runtime>}</>;
}

function buildRouteProps(model: AppModel) {
  const { route, walletState, booking, chain, offers } = model;
  const currentSlot = booking.selected ?? model.currentSlot;
  return {
    route,
    headingRef: model.bindHeading,
    stateName: model.stateName,
    copied: model.copied,
    onCopy: model.copy,
    manageProps: {
      headingRef: model.bindHeading,
      state: chain.state,
      record: chain.record,
      latestTimestamp: chain.timestamp,
      blockNumber: chain.blockNumber,
      wallet: walletState.wallet,
      wallets: walletState.wallets,
      emailAvailable: walletState.emailAvailable,
      emailState: walletState.emailState,
      onEmailPrepare: walletState.prepareEmail,
      connect: model.connect,
      id: route.name === "booking" ? route.id : "",
      onCopy: model.copy,
      copied: model.copied,
      onCancelled: () => void model.cancel.run(),
      onCheck: () => void model.cancel.checkStatus(),
      onRefresh: chain.refresh,
      requestedAt: model.cancel.requestedAt,
      flow: booking.flow,
      rating: {
        flow: model.rate.flow,
        stars: model.rate.selection.stars,
        comment: model.rate.selection.comment,
        onStars: (stars: number) => model.rate.setSelection((value) => ({ ...value, stars })),
        onComment: (comment: string) => model.rate.setSelection((value) => ({ ...value, comment })),
        onSubmit: () => void model.rate.run(),
        onCheck: () => void model.rate.checkStatus(),
      },
    },
    confirmProps: {
      headingRef: model.bindHeading,
      slot: currentSlot,
      sessionKeyAddress: walletState.sessionKeyAddress,
      copied: model.copied,
      onCopy: model.copy,
      wallet: walletState.wallet,
      wallets: walletState.wallets,
      emailAvailable: walletState.emailAvailable,
      emailState: walletState.emailState,
      onEmailPrepare: walletState.prepareEmail,
      connect: model.connect,
      flow: booking.flow,
      onRun: () => void booking.run(),
      onCheck: () => void booking.checkStatus(),
      onStartAgain: () => {
        walletState.wallet?.disconnect();
        walletState.setWallet(null);
        booking.setFlow({ step: "idle" });
      },
      onDisconnect: () => {
        walletState.wallet?.disconnect();
        walletState.setWallet(null);
        booking.setFlow({ step: "idle" });
      },
      bookingRecord: chain.record,
    },
    shopProps: {
      headingRef: model.bindHeading,
      slots: offers.slots,
      loading: offers.loadingOffers,
      relayError: offers.relayError,
      wakingAttempt: offers.wakingAttempt,
      headStale: offers.headStale,
      slotTaken: model.slotTaken,
      slotTakenRoom: model.slotTakenRoom,
      onRefresh: offers.refresh,
      onBegin: model.begin,
      confirmed: model.confirmed,
      resultSlot: currentSlot,
      flow: booking.flow,
      wallet: walletState.wallet,
      bookingRecord: chain.record,
      copied: model.copied,
      onCopy: model.copy,
    },
  };
}

package com.beavent.backend.platform.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.platform.ChatGateway;
import org.junit.jupiter.api.Test;

/** The WhatsApp and Telegram adapters: the log providers keep what they are given, the stubs never send (plan 8.4). */
class ChatGatewaysTest {

    @Test
    void theLogProvidersKeepWhatTheyAreAskedToSend() {
        var whatsapp = new LoggingChatGateways.WhatsApp();
        var telegram = new LoggingChatGateways.Telegram();
        assertThat(whatsapp.app()).isEqualTo(ChatGateway.App.WHATSAPP);
        assertThat(telegram.app()).isEqualTo(ChatGateway.App.TELEGRAM);

        whatsapp.send("+251911000000", "Your booking is confirmed", "booking_confirmed");
        telegram.send("12345", "Your booking is confirmed", null);
        assertThat(whatsapp.messagesTo("+251911000000")).containsExactly("Your booking is confirmed");
        assertThat(telegram.messagesTo("12345")).containsExactly("Your booking is confirmed");
        assertThat(whatsapp.messagesTo("12345")).isEmpty();
    }

    @Test
    void theRealProvidersAreStubsThatRefuseToSendUntilTheyAreConnected() {
        var meta = new StubChatGateways.MetaWhatsApp("1234567890", "v21.0");
        var bot = new StubChatGateways.TelegramBot("beavent_bot");
        assertThat(meta.app()).isEqualTo(ChatGateway.App.WHATSAPP);
        assertThat(bot.app()).isEqualTo(ChatGateway.App.TELEGRAM);
        assertThatThrownBy(() -> meta.send("+251911000000", "Hello", "hello"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("not connected");
        assertThatThrownBy(() -> bot.send("12345", "Hello", null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("not connected");
    }
}

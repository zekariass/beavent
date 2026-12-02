package com.beavent.backend.platform.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import org.junit.jupiter.api.Test;

/** A body that does not declare its length (chunked) is cut off at the limit while it is read. */
class RequestSizeLimitFilterTest {

    private static ServletInputStream of(int bytes) {
        ByteArrayInputStream in = new ByteArrayInputStream(new byte[bytes]);
        return new ServletInputStream() {
            @Override
            public int read() {
                return in.read();
            }

            @Override
            public boolean isFinished() {
                return in.available() == 0;
            }

            @Override
            public boolean isReady() {
                return true;
            }

            @Override
            public void setReadListener(ReadListener listener) {}
        };
    }

    @Test
    void readsUpToTheLimitAndNoFurther() throws IOException {
        assertThat(new RequestSizeLimitFilter.Counting(of(100), 100).readAllBytes())
                .hasSize(100);
        assertThatThrownBy(() -> new RequestSizeLimitFilter.Counting(of(101), 100).readAllBytes())
                .isInstanceOf(RequestSizeLimitFilter.BodyTooLargeException.class);
    }
}

package com.beavent.backend.platform;

/** An expected, client-facing failure rendered as problem+json with {@link ProblemCode}. */
public class ApiException extends RuntimeException {

    private final ProblemCode code;
    private final java.util.Map<String, Object> extensions;

    public ApiException(ProblemCode code) {
        this(code, code.defaultDetail());
    }

    public ApiException(ProblemCode code, String detail) {
        this(code, detail, java.util.Map.of());
    }

    /**
     * @param extensions more properties of the problem (RFC 9457 extension members), such as the {@code clashes} of a
     *     class that cannot be held; kept as given
     */
    public ApiException(ProblemCode code, String detail, java.util.Map<String, Object> extensions) {
        super(detail);
        this.code = code;
        this.extensions = java.util.Map.copyOf(extensions);
    }

    public ProblemCode code() {
        return code;
    }

    public java.util.Map<String, Object> extensions() {
        return extensions;
    }
}

package com.beavent.backend.platform.web;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import io.lettuce.core.RedisCommandTimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Every error leaves the API as {@code application/problem+json} with a stable {@code code} and the
 * {@code requestId} (docs/03 §2.4).
 */
@RestControllerAdvice
public class ProblemHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemHandler.class);

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ProblemDetail> handleApi(ApiException exception) {
        ProblemDetail problem = problem(exception.code(), exception.getMessage());
        exception.extensions().forEach(problem::setProperty);
        ResponseEntity.BodyBuilder response = ResponseEntity.status(problem.getStatus());
        if (exception.code() == ProblemCode.RATE_LIMITED
                && exception.extensions().get("retryAfterSeconds") instanceof Number seconds) {
            response.header(HttpHeaders.RETRY_AFTER, String.valueOf(seconds.longValue()));
        }
        return response.body(problem);
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<ProblemDetail> handleDatabase(DataAccessException exception) {
        if (redisUnreachable(exception)) {
            // Not a fault of the request: a rate limit that cannot be counted refuses it (no code is sent unlimited),
            // and the caller is told to come back.
            log.warn("Redis did not answer: {}", exception.toString());
            ProblemDetail busy =
                    problem(ProblemCode.INTERNAL, "The service is busy right now. Please try again in a moment.");
            busy.setStatus(HttpStatus.SERVICE_UNAVAILABLE);
            busy.setTitle(HttpStatus.SERVICE_UNAVAILABLE.getReasonPhrase());
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .header(HttpHeaders.RETRY_AFTER, "5")
                    .body(busy);
        }
        ProblemCode code = SqlStateProblems.from(exception);
        if (code == ProblemCode.INTERNAL) {
            log.error("Unmapped database error", exception);
        } else {
            log.info(
                    "Database rule rejected request: {} ({})",
                    code,
                    exception.getMostSpecificCause().getMessage());
        }
        return respond(problem(code, code.defaultDetail()));
    }

    /** A Redis command that timed out, or a Redis that cannot be connected to. */
    private static boolean redisUnreachable(DataAccessException exception) {
        return exception instanceof RedisConnectionFailureException
                || exception.getCause() instanceof RedisCommandTimeoutException;
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> handleUnexpected(Exception exception) {
        log.error("Unhandled error", exception);
        return respond(problem(ProblemCode.INTERNAL, ProblemCode.INTERNAL.defaultDetail()));
    }

    /** A body that passed {@link RequestSizeLimitFilter}'s limit while being read answers {@code 413}, not {@code 400}. */
    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException exception, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof RequestSizeLimitFilter.BodyTooLargeException) {
                return super.handleHttpMessageNotReadable(exception, headers, HttpStatus.CONTENT_TOO_LARGE, request);
            }
        }
        return super.handleHttpMessageNotReadable(exception, headers, status, request);
    }

    /** Framework errors (validation, unsupported media type, ...) also get a code and the request id. */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception exception, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ResponseEntity<Object> response = super.handleExceptionInternal(exception, body, headers, status, request);
        if (response != null && response.getBody() instanceof ProblemDetail detail) {
            if (detail.getProperties() == null || !detail.getProperties().containsKey("code")) {
                ProblemCode code = status.is4xxClientError() ? ProblemCode.VALIDATION_FAILED : ProblemCode.INTERNAL;
                detail.setProperty("code", code.name());
                detail.setType(code.type());
            }
            detail.setProperty("requestId", MDC.get(RequestIdFilter.MDC_KEY));
        }
        return response;
    }

    static ProblemDetail problem(ProblemCode code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(code.status(), detail);
        problem.setType(code.type());
        problem.setTitle(code.status().getReasonPhrase());
        problem.setProperty("code", code.name());
        problem.setProperty("requestId", MDC.get(RequestIdFilter.MDC_KEY));
        return problem;
    }

    private static ResponseEntity<ProblemDetail> respond(ProblemDetail problem) {
        return ResponseEntity.status(problem.getStatus()).body(problem);
    }
}

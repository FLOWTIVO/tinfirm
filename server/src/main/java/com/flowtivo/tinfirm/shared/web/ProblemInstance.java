package com.flowtivo.tinfirm.shared.web;

import java.net.URI;
import java.util.List;

import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpRequest;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponse;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Every problem document the API's handlers answer names the request's path as its {@code instance} (RFC 9457), as up to
 * Spring Framework 7.0 did by itself: 7.1 no longer fills it in (the test report's O-1). The path only, never the query,
 * which may carry a token. A handler that names an instance of its own keeps it.
 * <p>
 * Problems written outside Spring MVC (SCIM's filter, the answers of {@link BusyAnswerOutsideTheSession}) never had an
 * instance and have none.
 */
@Configuration(proxyBeanMethods = false)
class ProblemInstance implements WebMvcConfigurer {

    @Override
    public void addErrorResponseInterceptors(List<ErrorResponse.Interceptor> interceptors) {
        interceptors.add(new PathAsInstance());
    }

    /** Sets a problem's missing {@code instance} to the request's raw path. */
    static final class PathAsInstance implements ErrorResponse.Interceptor {

        @Override
        public void handleError(ProblemDetail detail, ErrorResponse errorResponse) {
            // Only the variant with the request can name the path; Spring calls that one.
        }

        @Override
        public void handleError(ProblemDetail detail, ErrorResponse errorResponse, HttpRequest request) {
            if (detail.getInstance() != null) {
                return;
            }
            String path = request.getURI().getRawPath();
            if (path != null && !path.isEmpty()) {
                detail.setInstance(URI.create(path));
            }
        }
    }
}

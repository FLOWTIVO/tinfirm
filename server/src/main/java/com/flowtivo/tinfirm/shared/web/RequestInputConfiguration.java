package com.flowtivo.tinfirm.shared.web;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.tomcat.TomcatConnectorCustomizer;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.session.web.http.SessionRepositoryFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * Registers {@link RequestInputFilter}, {@link BodylessRequestFilter} and {@link SessionAnswered} for every request, and
 * has Tomcat send {@code 100 Continue} only once a handler reads the body.
 */
@Configuration(proxyBeanMethods = false)
class RequestInputConfiguration {

    @Bean
    FilterRegistrationBean<RequestInputFilter> requestInputFilter(
            @Qualifier("handlerExceptionResolver") HandlerExceptionResolver resolver) {
        FilterRegistrationBean<RequestInputFilter> registration = new FilterRegistrationBean<>(
                new RequestInputFilter(resolver));
        registration.addUrlPatterns("/*");
        // Right after the character encoding filter (HIGHEST_PRECEDENCE), outside Spring Session's filter, Spring
        // Security's chains (-100) and the MCP endpoint's filter (0), so that it sees what each of them throws.
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 1);
        return registration;
    }

    /** {@link BodylessRequestFilter}, right inside {@link RequestInputFilter}, before anything reads a body. */
    @Bean
    FilterRegistrationBean<BodylessRequestFilter> bodylessRequestFilter(
            @Qualifier("handlerExceptionResolver") HandlerExceptionResolver resolver) {
        FilterRegistrationBean<BodylessRequestFilter> registration = new FilterRegistrationBean<>(
                new BodylessRequestFilter(resolver));
        registration.addUrlPatterns("/api/*");
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 2);
        return registration;
    }

    /**
     * Tomcat answers {@code Expect: 100-continue} only when the handler reads the body, not at once: a request refused
     * before (401, 403, 413) never makes its client send the body it would discard (O-3).
     */
    @Bean
    TomcatConnectorCustomizer continueOnRead() {
        return connector -> connector.setProperty("continueResponseTiming", "onRead");
    }

    /** {@link BusyAnswerOutsideTheSession}, before the dispatcher's own exception resolvers. */
    @Bean
    HandlerExceptionResolver busyAnswerOutsideTheSession() {
        return new BusyAnswerOutsideTheSession();
    }

    /** {@link SessionAnswered}, right inside Spring Session's filter ({@code spring.session.servlet.filter-order}). */
    @Bean
    FilterRegistrationBean<SessionAnswered> sessionAnsweredFilter(
            @Value("${spring.session.servlet.filter-order:" + SessionRepositoryFilter.DEFAULT_ORDER + "}") int order) {
        FilterRegistrationBean<SessionAnswered> registration = new FilterRegistrationBean<>(new SessionAnswered());
        registration.addUrlPatterns("/*");
        registration.setOrder(order + 1);
        return registration;
    }
}

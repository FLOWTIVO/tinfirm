package com.flowtivo.tinfirm.identity.internal;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface UserRepository extends JpaRepository<UserEntity, UUID> {

    Optional<UserEntity> findByEmail(String email);

    boolean existsByEmail(String email);

    Optional<UserEntity> findByOidcIssuerAndOidcSubject(String oidcIssuer, String oidcSubject);

    /** The user whose last Entra v2.0 login named this tenant and object (the package 5 contract, §3.8). */
    Optional<UserEntity> findByOidcTenantIdAndOidcObjectId(String oidcTenantId, String oidcObjectId);

    List<UserEntity> findAllByOrderByEmailAsc(Limit limit);

    List<UserEntity> findByEmailGreaterThanOrderByEmailAsc(String email, Limit limit);

    /** Locks all active instance admins (in id order, to avoid deadlocks) and returns their ids. */
    @Query(value = "SELECT id FROM app_user WHERE instance_admin AND active ORDER BY id FOR UPDATE", nativeQuery = true)
    List<UUID> lockActiveInstanceAdmins();

    /**
     * Records a sign-in of an active user: its time, without checking or moving the row's version, so that sign-ins of
     * the same user at the same moment, and a sign-in at the moment an admin or SCIM changes the user, never conflict
     * (the test report's F-4). The entity never writes the column on update ({@link UserEntity}).
     *
     * @return 1, or 0 when the user is not active (any more): the sign-in is refused
     */
    @Modifying(flushAutomatically = true, clearAutomatically = false)
    @Query(value = "UPDATE app_user SET last_login_at = :now WHERE id = :id AND active", nativeQuery = true)
    int recordSignIn(@Param("id") UUID id, @Param("now") Instant now);

    /**
     * As {@link #recordSignIn(UUID, Instant)}, for an OIDC sign-in, with the Entra tenant and object it names (both
     * null for one that names none, or when another user holds them).
     */
    @Modifying(flushAutomatically = true, clearAutomatically = false)
    @Query(value = """
            UPDATE app_user SET last_login_at = :now, oidc_tenant_id = :tenantId, oidc_object_id = :objectId
             WHERE id = :id AND active
            """, nativeQuery = true)
    int recordSignIn(@Param("id") UUID id, @Param("now") Instant now, @Param("tenantId") @Nullable String tenantId,
            @Param("objectId") @Nullable String objectId);

    /** Locks the user's row (serializes per-user limits such as the cap of personal access tokens). */
    @Query(value = "SELECT id FROM app_user WHERE id = :id FOR UPDATE", nativeQuery = true)
    Optional<UUID> lockById(@Param("id") UUID id);
}

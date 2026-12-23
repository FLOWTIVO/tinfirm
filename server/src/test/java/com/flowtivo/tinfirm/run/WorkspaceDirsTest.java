package com.flowtivo.tinfirm.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;

class WorkspaceDirsTest {

    @Test
    void directoriesAreSlugsOfTheRepositoryNamesOfAtMostFortyCharacters() {
        assertThat(WorkspaceDirs.unique("server", List.of())).isEqualTo("server");
        assertThat(WorkspaceDirs.unique("Web App", List.of())).isEqualTo("web-app");
        assertThat(WorkspaceDirs.unique("...", List.of())).isEqualTo("repo");
        assertThat(WorkspaceDirs.unique("a".repeat(60), List.of())).hasSize(40);
        assertThat(WorkspaceDirs.unique("a".repeat(39) + "-b", List.of())).isEqualTo("a".repeat(39));
    }

    @Test
    void aTakenDirectoryGetsTheNextFreeNumber() {
        List<String> taken = new ArrayList<>();
        for (String name : List.of("Shop Server", "shop-server", "shop/server", "---", "!")) {
            taken.add(WorkspaceDirs.unique(name, taken));
        }
        assertThat(taken).containsExactly("shop-server", "shop-server-2", "shop-server-3", "repo", "repo-2");
    }
}

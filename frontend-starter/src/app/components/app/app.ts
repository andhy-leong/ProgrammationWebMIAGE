import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { MiniPlayerComponent } from '../mini-player/mini-player';
import { MusicVisualizerComponent } from '../music-visualizer/music-visualizer';
import { NowPlayingComponent } from '../now-playing/now-playing';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, MiniPlayerComponent, NowPlayingComponent, MusicVisualizerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly player = inject(PlayerService);
  private readonly router = inject(Router);

  constructor() {
    // Si un token existe au rechargement de la page, récupérer le profil utilisateur
    if (this.auth.token() && !this.auth.currentUser()) {
      this.auth.profile().subscribe({
        error: () => this.auth.logout(),
      });
    }
  }

  logout(): void {
    // La musique se coupe toute seule (le PlayerService surveille la déconnexion)
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}

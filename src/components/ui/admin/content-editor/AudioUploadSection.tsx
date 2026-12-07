import React, { useState } from 'react';
import { useAppSelector } from '@/src/store/hooks';
import { useAdminApi } from '@/src/hooks/useAdminApi';
import { getSignedAudioUrl } from '@/src/services/lessonAudio';
import { Button } from '@/src/components/ui/button';
import { Upload, CheckCircle, Trash2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import AudioPlayButton from '@/src/components/ui/core/audio-play-button';

interface AudioUploadSectionProps {
  audioPath: string | null | undefined;
  onAudioPathChange: (audioPath: string | null) => void;
  contentItemId: string;
  className?: string;
}

export const AudioUploadSection: React.FC<AudioUploadSectionProps> = ({
  audioPath,
  onAudioPathChange,
  contentItemId,
  className = '',
}) => {
  const versionId = useAppSelector(state => state.lessonEditor.currentPageDocument?.ownerId);
  const lessonId = useAppSelector(state => state.lessonEditor.currentLesson?.id);
  const audioOwnerId = versionId ?? lessonId;
  const { makeAdminRequest } = useAdminApi();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files[0]) {
      setSelectedFile(event.target.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || !audioOwnerId || !contentItemId) return;

    setIsUploading(true);
    const toastId = toast.loading('Uploading audio file...');

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('lessonId', audioOwnerId);
      // Frozen attempts and copied versions retain the exact object URL they received.
      formData.append('contentItemId', versionId ? crypto.randomUUID() : contentItemId);

      const result = await makeAdminRequest('upload-audio', {
        method: 'POST',
        body: formData,
      });
      onAudioPathChange(result.audioPath);
      toast.success('Upload complete!', { id: toastId });
      setSelectedFile(null);
    } catch (error) {
      console.error('Upload failed:', error);
      toast.error(`Upload failed: ${error instanceof Error ? error.message : 'Please try again.'}`, { id: toastId });
    } finally {
      setIsUploading(false);
    }
  };

  const openAudioFile = async () => {
    if (!audioPath) return;
    // Open during the click so the browser permits the tab while Firebase signs the URL.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      toast.error('Allow pop-ups to open the audio file in a new tab.');
      return;
    }
    tab.opener = null;
    try {
      tab.location.replace(await getSignedAudioUrl(audioPath));
    } catch {
      tab.close();
      toast.error('Could not open the audio file. Please try again.');
    }
  };

  const handleDeleteAudio = async () => {
    if (!audioPath) return;
    if (versionId) {
      // Detach from this draft. An earlier delivery may still play the stored file.
      onAudioPathChange(null);
      return;
    }

    setIsDeleting(true);
    const toastId = toast.loading('Deleting audio file...');

    try {
      await makeAdminRequest('delete-audio', {
        method: 'POST',
        body: JSON.stringify({ audioPath }),
      });
      onAudioPathChange(null);
      toast.success('File deleted successfully.', { id: toastId });
    } catch (error) {
      console.error('Deletion failed:', error);
      toast.error(`Deletion failed: ${error instanceof Error ? error.message : 'Please try again.'}`, { id: toastId });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <label className="block text-sm font-medium text-gray-700">Audio</label>
      {!audioPath ? (
        <div className="border-2 border-dashed border-gray-200 rounded-lg p-4 bg-gray-50 hover:bg-gray-100 transition-colors">
          <div className="flex items-center space-x-3">
            <div className="flex-1">
              <input
                type="file"
                onChange={handleFileChange}
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                accept="audio/*"
                disabled={isUploading}
              />
              {selectedFile && <p className="mt-1 text-xs text-gray-500">Selected: {selectedFile.name}</p>}
            </div>
            <Button
              onClick={handleUpload}
              disabled={!selectedFile || !audioOwnerId || !contentItemId || isUploading}
              className="px-4 py-2 min-w-[100px]"
              size="sm">
              {isUploading ? (
                <>
                  <Loader2 className="animate-spin h-4 w-4 mr-2" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 mr-2" />
                  Upload
                </>
              )}
            </Button>
          </div>
        </div>
      ) : (
        <div className="border border-green-200 bg-green-50 rounded-lg p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className="flex-shrink-0">
                <CheckCircle className="h-5 w-5 text-green-600" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-green-800">Audio file uploaded</p>
                <button
                  type="button"
                  onClick={openAudioFile}
                  className="text-sm text-green-600 hover:text-green-800 underline truncate block">
                  {audioPath.split('/').pop()}
                </button>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              {audioPath && (
                <AudioPlayButton
                  audioPath={audioPath}
                  size="sm"
                  className="text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                />
              )}
              <Button
                variant="ghost"
                size="sm"
                className="text-red-600 hover:text-red-800 hover:bg-red-50"
                aria-label="Remove audio"
                onClick={handleDeleteAudio}
                disabled={isDeleting}>
                {isDeleting ? <Loader2 className="animate-spin h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

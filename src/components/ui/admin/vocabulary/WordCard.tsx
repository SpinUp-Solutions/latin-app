import React, { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Badge } from '@/src/components/ui/badge';
import { ChevronDown, ChevronRight, Volume2, List, ChevronUp, Trash2 } from 'lucide-react';
import { VocabularyWordWithId } from '@/src/types/vocabulary/index';
import { isVerb } from '@/src/utils/vocabUtils';
import { formatDeclensionBadge, formatEnumLabel } from '@/src/utils/schema-helpers';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/src/components/ui/alert-dialog';

interface WordCardProps {
  word: VocabularyWordWithId;
  onSelect: (word: VocabularyWordWithId) => void;
  onDelete?: (word: VocabularyWordWithId) => void;
  isSelected?: boolean;
  isLast?: boolean;
  isDeleting?: boolean;
}

const ExpandableDefinitions: React.FC<{ definitions: string[] }> = ({ definitions }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const showExpandButton = definitions.length > 3;
  const visibleDefinitions = isExpanded ? definitions : definitions.slice(0, 3);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-medium text-sm text-gray-700">Definitions:</span>
        {showExpandButton && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsExpanded(!isExpanded)}
            className="h-6 px-2 text-xs text-gray-500 hover:text-gray-700">
            {isExpanded ? (
              <>
                <ChevronUp className="h-3 w-3 mr-1" />
                Show Less
              </>
            ) : (
              <>
                <List className="h-3 w-3 mr-1" />
                Show All ({definitions.length})
              </>
            )}
          </Button>
        )}
      </div>
      <ul className="divide-y divide-gray-100">
        {visibleDefinitions.map((def, idx) => (
          <li
            key={idx}
            className="flex items-start gap-2 py-1.5 text-sm leading-relaxed text-gray-600 first:pt-0 last:pb-0">
            <span className="text-gray-400 mt-1 text-xs">{idx + 1}.</span>
            <span className="flex-1">{def}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const WordCard: React.FC<WordCardProps> = ({
  word,
  onSelect,
  onDelete,
  isSelected = false,
  isLast = false,
  isDeleting = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowDeleteDialog(true);
  };

  const handleDeleteConfirm = () => {
    setShowDeleteDialog(false);
    if (onDelete) {
      onDelete(word);
    }
  };

  return (
    <>
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Word</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>{word.word}</strong> ({word.translation})? This action cannot be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteConfirm} className="bg-red-600 hover:bg-red-700">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div
        role="button"
        tabIndex={0}
        className={`cursor-pointer bg-white transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          isSelected
            ? 'border-l-2 border-l-primary bg-primary/5'
            : 'border-l-2 border-l-transparent hover:bg-roman-parchment/60'
        } ${!isLast ? 'border-b border-gray-200' : ''} ${isDeleting ? 'opacity-50 pointer-events-none' : ''}`}
        onClick={() => onSelect(word)}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
          event.preventDefault();
          onSelect(word);
        }}>
        {/* Main header row */}
        <div className="flex items-center justify-between px-4 py-3 gap-3">
          {/* The headword is never cut off: in a narrow list the translation moves to a line of its own. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <button
              onClick={e => {
                e.stopPropagation();
                setIsExpanded(!isExpanded);
                onSelect(word);
              }}
              className="flex min-w-0 items-center gap-2 text-left hover:text-roman-red transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 rounded"
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} details for ${word.word}`}>
              {isExpanded ? (
                <ChevronDown className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0" />
              )}
              <span className="break-words font-serif font-semibold text-roman-red text-lg">{word.word}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="shrink-0 border-border bg-roman-parchment text-foreground">
                {word.part_of_speech}
              </Badge>

              {word.part_of_speech === 'noun' && word.declension && (
                <Badge variant="outline" className="text-xs">
                  {formatDeclensionBadge(word.declension)}
                </Badge>
              )}

              {word.part_of_speech === 'verb' && word.conjugation && (
                <Badge variant="outline" className="text-xs">
                  Conjugation {word.conjugation}
                </Badge>
              )}

              {word.part_of_speech === 'adjective' && word.declension && (
                <Badge variant="outline" className="text-xs">
                  {formatDeclensionBadge(word.declension)}
                </Badge>
              )}
            </div>

            <div className="min-w-[8rem] flex-1">
              <p className="text-gray-700 truncate font-medium" title={word.translation}>
                {word.translation}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {word.pronunciation && (
              <Button
                variant="ghost"
                size="sm"
                onClick={e => e.stopPropagation()}
                className="h-8 w-8 p-0 text-gray-500 hover:text-gray-700"
                title={`Pronunciation: ${word.pronunciation}`}>
                <Volume2 className="h-4 w-4" />
              </Button>
            )}
            {onDelete && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDeleteClick}
                disabled={isDeleting}
                className="h-8 w-8 p-0 text-gray-500 hover:text-red-600"
                title="Delete word">
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {/* Expanded content */}
        {isExpanded && (
          <div className="px-4 pb-4 pt-0 border-t border-gray-100">
            <div className="space-y-4 mt-3">
              <div className="text-sm space-y-2">
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-gray-600">
                  {word.part_of_speech === 'noun' && word.gender && (
                    <span>
                      <strong>Gender:</strong> {formatEnumLabel(word.gender)}
                    </span>
                  )}
                  {word.pronunciation && (
                    <span>
                      <strong>Pronunciation:</strong> {word.pronunciation}
                    </span>
                  )}
                  {word.part_of_speech === 'noun' && word.declension && (
                    <span>
                      <strong>Declension:</strong>{' '}
                      {word.declension === 'indeclinable' ? 'Indeclinable' : word.declension}
                    </span>
                  )}
                  {word.part_of_speech === 'verb' && word.conjugation && (
                    <span>
                      <strong>Conjugation:</strong> {word.conjugation}
                    </span>
                  )}
                  {word.part_of_speech === 'adjective' && word.declension && (
                    <span>
                      <strong>Declension:</strong>{' '}
                      {word.declension === 'indeclinable' ? 'Indeclinable' : word.declension}
                    </span>
                  )}
                  {word.part_of_speech === 'verb' && word.is_deponent && (
                    <span>
                      <strong>Deponent:</strong> Yes
                    </span>
                  )}
                </div>
              </div>

              {isVerb(word) && Array.isArray(word.principal_parts) && word.principal_parts.length > 0 && (
                <div>
                  <span className="text-sm font-medium text-gray-700 mr-2">Principal Parts:</span>
                  {word.principal_parts.map((part, idx) => (
                    <Badge key={idx} variant="secondary" className="mr-1 text-xs">
                      {part.full_form || part.shortened_form}
                    </Badge>
                  ))}
                </div>
              )}

              {/* Definitions */}
              {word.definitions && word.definitions.length > 0 && (
                <ExpandableDefinitions definitions={word.definitions} />
              )}

              {/* Etymology - simple and compact */}
              {word.etymology && (
                <div>
                  <span className="text-sm font-medium text-gray-700">Etymology:</span>
                  <p className="text-sm text-gray-600 italic mt-1">{word.etymology}</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
